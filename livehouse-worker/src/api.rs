use std::{
    collections::HashMap,
    convert::Infallible,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use bytes::Bytes;
use futures_util::{SinkExt, StreamExt};
use http::{HeaderMap, Method, Request, Response, StatusCode};
use http_body_util::{BodyExt, Full, Limited};
use hyper::{body::Incoming as HyperIncoming, upgrade::Upgraded};
use hyper_util::rt::TokioIo;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use subtle::ConstantTimeEq;
use tokio::sync::{mpsc, RwLock, Semaphore};
use tokio_tungstenite::{
    tungstenite::{handshake::derive_accept_key, protocol::Role as WebSocketRole, Message},
    WebSocketStream,
};
use tower::service_fn;

use crate::{
    auth::{Principal, SharedAuthenticator},
    model::{now_ms, PlayMode, Track, User},
    protocol::{
        event, json_response, sync_required, ErrorCode, HttpResponse, Incoming, LivehouseError,
    },
    room::{lag_is_fatal, Room, RoomManager, Session},
    store::RedisStore,
};

type HyperRequest = Request<HyperIncoming>;
type Socket = WebSocketStream<TokioIo<Upgraded>>;

#[derive(Default)]
pub struct EntryLimiter {
    windows: Mutex<HashMap<String, (Instant, u32)>>,
}

impl EntryLimiter {
    fn allow(&self, key: String, limit: u32) -> bool {
        let now = Instant::now();
        let mut windows = self.windows.lock().expect("entry limiter lock");
        if windows.len() > 10_000 {
            windows
                .retain(|_, (started, _)| now.duration_since(*started) < Duration::from_secs(3600));
        }
        let (started, count) = windows.entry(key).or_insert((now, 0));
        if now.duration_since(*started) >= Duration::from_secs(60) {
            *started = now;
            *count = 0;
        }
        if *count >= limit {
            return false;
        }
        *count += 1;
        true
    }
}

#[derive(Clone)]
pub struct AppState {
    pub rooms: Arc<RoomManager>,
    pub auth: SharedAuthenticator,
    pub internal_token: Option<Arc<str>>,
    pub node_id: Arc<str>,
    pub store: Arc<RedisStore>,
    pub http: reqwest::Client,
    pub allowed_origins: Arc<Vec<String>>,
    pub allow_no_origin: bool,
    pub limiter: Arc<EntryLimiter>,
}

pub fn router(
    state: AppState,
) -> impl tower::Service<
    HyperRequest,
    Response = HttpResponse,
    Error = Infallible,
    Future = impl std::future::Future<Output = Result<HttpResponse, Infallible>> + Send,
> + Clone {
    service_fn(move |request: HyperRequest| {
        let state = state.clone();
        async move {
            let result = match (request.method(), request.uri().path()) {
                (&Method::GET, "/healthz") => Ok(json_response(StatusCode::OK, "ok")),
                (&Method::GET, "/ws") => websocket(state, request).await,
                (&Method::POST, "/rpc") => rpc(state, request).await,
                _ => Err(LivehouseError::not_found("接口不存在")),
            };
            Ok::<_, Infallible>(match result {
                Ok(response) => response,
                Err(error) => error.into_response(),
            })
        }
    })
}

#[derive(Default)]
struct ConnectQuery {
    room_id: String,
}

fn connect_query(request: &HyperRequest) -> Result<ConnectQuery, LivehouseError> {
    let mut query = ConnectQuery::default();
    for (key, value) in
        url::form_urlencoded::parse(request.uri().query().unwrap_or_default().as_bytes())
    {
        match key.as_ref() {
            "roomId" | "houseId" => query.room_id = value.into_owned(),
            _ => {}
        }
    }
    if query.room_id.is_empty() || query.room_id.len() > 128 {
        return Err(LivehouseError::invalid("房间 ID 无效"));
    }
    Ok(query)
}

fn check_origin(state: &AppState, headers: &HeaderMap) -> Result<(), LivehouseError> {
    let origin = headers
        .get(http::header::ORIGIN)
        .and_then(|value| value.to_str().ok());
    match origin {
        Some(origin)
            if state
                .allowed_origins
                .iter()
                .any(|allowed| allowed == origin) =>
        {
            Ok(())
        }
        Some(_) => Err(LivehouseError::new(
            ErrorCode::Forbidden,
            "WebSocket Origin 不在允许列表中",
        )),
        None if state.allow_no_origin => Ok(()),
        None => Err(LivehouseError::new(
            ErrorCode::Forbidden,
            "WebSocket 请求缺少 Origin",
        )),
    }
}

async fn websocket(state: AppState, request: HyperRequest) -> Result<HttpResponse, LivehouseError> {
    let query = connect_query(&request)?;
    check_origin(&state, request.headers())?;
    let (owner, _) = state
        .store
        .assigned_node(&query.room_id, &state.node_id)
        .await
        .map_err(|error| LivehouseError::unavailable(error.to_string()))?;
    if owner != state.node_id.as_ref() {
        return Err(LivehouseError::unavailable("房间归属其他 livehouse 节点"));
    }
    let key = request
        .headers()
        .get(http::header::SEC_WEBSOCKET_KEY)
        .and_then(|value| value.to_str().ok())
        .ok_or_else(|| LivehouseError::invalid("缺少 WebSocket key"))?
        .to_owned();
    let client_ip = request
        .headers()
        .get("X-Forwarded-For")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.split(',').next())
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .unwrap_or("unknown")
        .to_owned();
    let response = Response::builder()
        .status(StatusCode::SWITCHING_PROTOCOLS)
        .header(http::header::UPGRADE, "websocket")
        .header(http::header::CONNECTION, "Upgrade")
        .header(
            http::header::SEC_WEBSOCKET_ACCEPT,
            derive_accept_key(key.as_bytes()),
        )
        .body(Full::new(Bytes::new()))
        .expect("valid WebSocket upgrade response");
    tokio::spawn(async move {
        match hyper::upgrade::on(request).await {
            Ok(upgraded) => {
                let socket = WebSocketStream::from_raw_socket(
                    TokioIo::new(upgraded),
                    WebSocketRole::Server,
                    None,
                )
                .await;
                serve_websocket(state, socket, query.room_id, client_ip).await;
            }
            Err(error) => tracing::warn!(%error, "WebSocket upgrade failed"),
        }
    });
    Ok(response)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AuthenticateRequest {
    #[serde(default)]
    access_token: String,
    #[serde(default)]
    display_name: Option<String>,
    #[serde(default)]
    password: String,
    #[serde(default)]
    guest_id: Option<String>,
    #[serde(default, rename = "clientTimeMs")]
    _client_time_ms: u64,
}

async fn authenticate_socket(
    state: &AppState,
    room_id: &str,
    input: AuthenticateRequest,
) -> Result<(Arc<Room>, Session), LivehouseError> {
    let principal = if !input.access_token.is_empty() {
        Some(state.auth.authenticate(&input.access_token).await?)
    } else {
        Some(Principal::guest_with_id(
            input.guest_id.clone(),
            input.display_name.clone(),
        )?)
    };
    let (room, session) = state
        .rooms
        .authenticate(room_id, principal, Some(&input.password))
        .await?;
    if session.user.kind == crate::model::UserKind::Guest {
        if let Some(name) = input.display_name.filter(|n| !n.trim().is_empty()) {
            let mut session = session;
            let user = User::from_guest_profile(name, &session.user)?;
            session.user = user;
            return Ok((room, session));
        }
    }
    Ok((room, session))
}

async fn first_message(
    receiver: &mut futures_util::stream::SplitStream<Socket>,
) -> Result<Incoming, LivehouseError> {
    let message = tokio::time::timeout(std::time::Duration::from_secs(5), receiver.next())
        .await
        .map_err(|_| LivehouseError::new(ErrorCode::Unauthenticated, "认证超时"))?
        .ok_or_else(|| LivehouseError::new(ErrorCode::Unauthenticated, "连接已关闭"))?
        .map_err(|_| LivehouseError::new(ErrorCode::Unauthenticated, "读取认证消息失败"))?;
    let raw = match message {
        Message::Text(raw) if raw.len() <= 16 * 1024 => raw,
        _ => {
            return Err(LivehouseError::invalid(
                "首帧必须是不超过 16 KiB 的认证文本消息",
            ))
        }
    };
    let incoming: Incoming = serde_json::from_str(&raw)
        .map_err(|_| LivehouseError::new(ErrorCode::InvalidMessage, "认证消息格式错误"))?;
    incoming.validate()?;
    if incoming.message_type != "session.authenticate" {
        return Err(LivehouseError::new(
            ErrorCode::Unauthenticated,
            "必须先完成 session.authenticate",
        ));
    }
    Ok(incoming)
}

async fn serve_websocket(state: AppState, socket: Socket, room_id: String, client_ip: String) {
    let (mut sender, mut receiver) = socket.split();
    let first = match first_message(&mut receiver).await {
        Ok(message) => message,
        Err(error) => {
            let _ = sender
                .send(Message::Text(
                    event("protocol.error", error).to_string().into(),
                ))
                .await;
            let _ = sender.send(Message::Close(None)).await;
            return;
        }
    };
    let input: AuthenticateRequest = match serde_json::from_value(first.data.clone()) {
        Ok(input) => input,
        Err(_) => {
            let _ = sender
                .send(Message::Text(
                    first
                        .failure(&LivehouseError::invalid("认证数据格式错误"))
                        .to_string()
                        .into(),
                ))
                .await;
            return;
        }
    };
    let member_id = rand::random::<u64>();
    let (room, session) = match authenticate_socket(&state, &room_id, input).await {
        Ok(authenticated) => authenticated,
        Err(error) => {
            if !state.limiter.allow(format!("auth-failed:{client_ip}"), 20) {
                let error =
                    LivehouseError::new(ErrorCode::RateLimited, "认证失败次数过多，请稍后再试");
                let _ = sender
                    .send(Message::Text(first.failure(&error).to_string().into()))
                    .await;
            } else {
                let _ = sender
                    .send(Message::Text(first.failure(&error).to_string().into()))
                    .await;
            }
            let _ = sender.send(Message::Close(None)).await;
            return;
        }
    };
    if session.user.kind == crate::model::UserKind::Guest
        && !state.limiter.allow(format!("guest:{client_ip}"), 30)
    {
        let error = LivehouseError::new(ErrorCode::RateLimited, "游客进入次数过多，请稍后再试");
        let _ = sender
            .send(Message::Text(first.failure(&error).to_string().into()))
            .await;
        let _ = sender.send(Message::Close(None)).await;
        return;
    }
    let (mut events, snapshot) = match room.join(member_id, session.clone()).await {
        Ok(joined) => joined,
        Err(error) => {
            let _ = sender
                .send(Message::Text(first.failure(&error).to_string().into()))
                .await;
            return;
        }
    };
    let authenticated = first.response(json!({
        "memberId": member_id,
        "principal": { "kind": session.user.kind, "name": session.user.name, "avatar": session.user.avatar },
        "role": session.role,
        "roomSessionExpiresAt": session.expires_at,
        "serverTimeMs": now_ms(),
    }));
    if sender
        .send(Message::Text(authenticated.to_string().into()))
        .await
        .is_err()
        || sender
            .send(Message::Text(
                event("room.snapshot", snapshot).to_string().into(),
            ))
            .await
            .is_err()
    {
        room.leave(member_id).await;
        return;
    }

    let (outbound, mut outgoing) = mpsc::channel::<Value>(128);
    let writer = tokio::spawn(async move {
        while let Some(message) = outgoing.recv().await {
            let close = matches!(
                message["type"].as_str(),
                Some("room.closed" | "session.revoked")
            );
            if sender
                .send(Message::Text(message.to_string().into()))
                .await
                .is_err()
            {
                break;
            }
            if close {
                let _ = sender.send(Message::Close(None)).await;
                break;
            }
        }
    });
    let event_output = outbound.clone();
    let event_task = tokio::spawn(async move {
        let mut lagged = 0;
        loop {
            match events.recv().await {
                Ok(raw) => {
                    let Ok(message) = serde_json::from_str::<Value>(&raw) else {
                        continue;
                    };
                    if message["type"] == "session.revoked"
                        && message["data"]["memberId"].as_u64() != Some(member_id)
                    {
                        continue;
                    }
                    let close = matches!(
                        message["type"].as_str(),
                        Some("room.closed" | "session.revoked")
                    );
                    if event_output.try_send(message).is_err() {
                        break;
                    }
                    if close {
                        break;
                    }
                }
                Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => {
                    lagged += 1;
                    if lag_is_fatal(lagged)
                        || event_output
                            .try_send(sync_required("broadcast_lagged"))
                            .is_err()
                    {
                        break;
                    }
                }
                Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
            }
        }
    });

    let current_session = Arc::new(RwLock::new(session));
    let pending = Arc::new(Semaphore::new(16));
    while let Some(message) = receiver.next().await {
        let raw = match message {
            Ok(Message::Text(raw)) if raw.len() <= 64 * 1024 => raw,
            Ok(Message::Ping(_)) | Ok(Message::Pong(_)) => continue,
            Ok(Message::Close(_)) => break,
            Ok(_) => {
                let _ = outbound.try_send(event(
                    "protocol.error",
                    LivehouseError::invalid("仅接受不超过 64 KiB 的 UTF-8 JSON 文本消息"),
                ));
                continue;
            }
            Err(_) => break,
        };
        let message = match serde_json::from_str::<Incoming>(&raw) {
            Ok(message) => message,
            Err(_) => {
                let _ = outbound.try_send(event(
                    "protocol.error",
                    LivehouseError::new(ErrorCode::InvalidMessage, "消息不是有效的协议请求"),
                ));
                continue;
            }
        };
        if let Err(error) = message.validate() {
            let _ = outbound.try_send(message.failure(&error));
            continue;
        }
        let Ok(permit) = pending.clone().try_acquire_owned() else {
            let _ = outbound.try_send(message.failure(&LivehouseError::new(
                ErrorCode::RateLimited,
                "未完成请求过多，请稍后再试",
            )));
            continue;
        };
        let output = outbound.clone();
        let state = state.clone();
        let room = room.clone();
        let session = current_session.clone();
        let room_id = room_id.clone();
        tokio::spawn(async move {
            let _permit = permit;
            let response = if message.message_type == "session.reauthenticate" {
                match decode_data::<AuthenticateRequest>(message.data.clone()) {
                    Ok(input) => match authenticate_socket(&state, &room_id, input).await {
                        Ok((_, next)) => {
                            let subject = session.read().await.subject.clone();
                            match room.reauthenticate(member_id, next, &subject).await {
                                Ok(next) => {
                                    *session.write().await = next.clone();
                                    Ok(
                                        json!({ "memberId": member_id, "role": next.role, "roomSessionExpiresAt": next.expires_at, "serverTimeMs": now_ms() }),
                                    )
                                }
                                Err(error) => Err(error),
                            }
                        }
                        Err(error) => Err(error),
                    },
                    Err(error) => Err(error),
                }
            } else {
                if session.read().await.expires_at <= now_ms() {
                    Err(LivehouseError::new(
                        ErrorCode::Unauthenticated,
                        "房间会话已过期，请重新认证",
                    ))
                } else {
                    execute(
                        &room,
                        &session,
                        Some(member_id),
                        &message.message_type,
                        message.data.clone(),
                    )
                    .await
                }
            };
            let response = match response {
                Ok(data) => message.response(data),
                Err(error) => message.failure(&error),
            };
            let _ = output.send(response).await;
        });
    }
    drop(outbound);
    event_task.abort();
    room.leave(member_id).await;
    writer.abort();
}

fn decode_data<T: serde::de::DeserializeOwned>(data: Value) -> Result<T, LivehouseError> {
    serde_json::from_value(data).map_err(|_| LivehouseError::invalid("请求数据格式错误"))
}

async fn execute(
    room: &Arc<Room>,
    current_session: &Arc<RwLock<Session>>,
    member_id: Option<u64>,
    operation: &str,
    data: Value,
) -> Result<Value, LivehouseError> {
    match operation {
        "clock.ping" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Ping {
                client_time_ms: u64,
            }
            let ping: Ping = decode_data(data)?;
            Ok(
                json!({ "clientTimeMs": ping.client_time_ms, "serverTimeMs": now_ms(), "queueChecksum": room.queue_checksum().await }),
            )
        }
        "room.sync" => Ok(json!(room.snapshot().await)),
        "chat.send" => {
            #[derive(Deserialize)]
            struct Chat {
                content: String,
            }
            let chat: Chat = decode_data(data)?;
            room.chat(current_session.read().await.user.clone(), chat.content)
                .await?;
            Ok(json!({}))
        }
        "member.update" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Update {
                name: String,
                #[serde(default)]
                client_time_ms: u64,
            }
            let member_id =
                member_id.ok_or_else(|| LivehouseError::invalid("仅 WebSocket 成员可更新资料"))?;
            let update: Update = decode_data(data)?;
            let current = current_session.read().await.user.clone();
            let user = User::from_guest_profile(update.name, &current)?;
            room.update_user(member_id, user.clone()).await?;
            current_session.write().await.user = user.clone();
            Ok(
                json!({ "user": user, "clientTimeMs": update.client_time_ms, "serverTimeMs": now_ms() }),
            )
        }
        "queue.enqueue" => {
            if member_id.is_some() {
                return Err(LivehouseError::new(
                    ErrorCode::UnknownType,
                    "点歌请使用 livehouse-api HTTP API",
                ));
            }
            let track: Track = decode_data(data)?;
            if track.song.id.trim().is_empty() || track.song.duration_ms == 0 {
                return Err(LivehouseError::invalid("准备好的歌曲数据不完整"));
            }
            let session = current_session.read().await.clone();
            let result = room.enqueue(track, &session).await?;
            Ok(json!(result))
        }
        "queue.remove" => {
            let session = current_session.read().await.clone();
            let removed = room.remove(decode_data(data)?, &session).await?;
            if member_id.is_some() {
                room.chat(session.user, format!("删除音乐 {}", removed.song.name))
                    .await?;
            }
            Ok(
                json!({ "id": removed.song.id, "source": removed.song.source, "name": removed.song.name }),
            )
        }
        "queue.like" => Ok(json!(room.like(decode_data(data)?).await?)),
        "queue.get" => Ok(json!(room.queue().await)),
        "playback.skipVote" => Ok(json!(
            room.vote(current_session.read().await.subject.clone())
                .await?
        )),
        "playback.get" => Ok(json!(room.playback().await)),
        "settings.get" => Ok(json!(room.settings().await)),
        "settings.set" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Settings {
                play_mode: Option<PlayMode>,
            }
            let settings: Settings = decode_data(data)?;
            if let Some(mode) = settings.play_mode {
                let session = current_session.read().await.clone();
                Ok(json!(room.set_play_mode(mode, &session).await?))
            } else {
                Ok(json!(room.settings().await))
            }
        }
        "members.get" => Ok(json!(room.members().await)),
        _ => Err(LivehouseError::new(
            ErrorCode::UnknownType,
            "未知或不适于房间通道的操作类型",
        )),
    }
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RpcRequest {
    #[serde(rename = "type")]
    operation: String,
    #[serde(default)]
    room_id: String,
    #[serde(default = "empty_data")]
    data: Value,
}
fn empty_data() -> Value {
    json!({})
}

#[derive(Deserialize)]
struct EnsureRoom {
    id: Option<String>,
}

async fn rpc(state: AppState, request: HyperRequest) -> Result<HttpResponse, LivehouseError> {
    let (parts, body) = request.into_parts();
    check_internal_token(&state, &parts.headers)?;
    let body = Limited::new(body, 1024 * 1024)
        .collect()
        .await
        .map_err(|_| LivehouseError::invalid("RPC 请求体过大或无法读取"))?
        .to_bytes();
    let request: RpcRequest = serde_json::from_slice(&body)
        .map_err(|_| LivehouseError::invalid("RPC 请求数据格式错误"))?;
    if !matches!(request.operation.as_str(), "room.ensure" | "room.list") {
        let (owner, address) = state
            .store
            .assigned_node(&request.room_id, &state.node_id)
            .await
            .map_err(|error| LivehouseError::unavailable(error.to_string()))?;
        if owner != state.node_id.as_ref() {
            let mut outgoing = state
                .http
                .post(format!("http://{address}/rpc"))
                .json(&request);
            if let Some(token) = &state.internal_token {
                outgoing = outgoing.bearer_auth(token);
            }
            if let Some(credential) = parts
                .headers
                .get("X-Alisten-Credential")
                .and_then(|value| value.to_str().ok())
            {
                outgoing = outgoing.header("X-Alisten-Credential", credential);
            }
            if let Some(guest_id) = parts
                .headers
                .get("X-Alisten-Guest-Id")
                .and_then(|value| value.to_str().ok())
            {
                outgoing = outgoing.header("X-Alisten-Guest-Id", guest_id);
            }
            let response = outgoing.send().await.map_err(|error| {
                LivehouseError::unavailable(format!("RPC 节点转发失败: {error}"))
            })?;
            let status =
                StatusCode::from_u16(response.status().as_u16()).unwrap_or(StatusCode::BAD_GATEWAY);
            let body = response
                .bytes()
                .await
                .map_err(|error| LivehouseError::unavailable(error.to_string()))?;
            return Ok(Response::builder()
                .status(status)
                .header(http::header::CONTENT_TYPE, "application/json")
                .body(Full::new(body))
                .expect("valid RPC forwarding response"));
        }
    }
    let data = match request.operation.as_str() {
        "room.ensure" => {
            let create: EnsureRoom = decode_rpc(request.data)?;
            let room_id = create
                .id
                .ok_or_else(|| LivehouseError::invalid("配置房间必须指定 ID"))?;
            json!(state.rooms.ensure(&room_id).await?.info().await)
        }
        "room.list" => json!(state.rooms.list().await?),
        "room.policy.invalidate" => {
            state.rooms.refresh_policy(&request.room_id).await?;
            json!({})
        }
        "room.delete" => {
            state.rooms.delete_room(&request.room_id).await?;
            json!({})
        }
        _ => {
            let credential = parts
                .headers
                .get("X-Alisten-Credential")
                .and_then(|value| value.to_str().ok())
                .unwrap_or_default();
            let principal = if credential.is_empty() {
                let display_name = request
                    .data
                    .get("user")
                    .and_then(|user| user.get("name"))
                    .and_then(Value::as_str)
                    .map(str::to_owned);
                let guest_id = parts
                    .headers
                    .get("X-Alisten-Guest-Id")
                    .and_then(|value| value.to_str().ok())
                    .map(str::to_owned);
                match guest_id {
                    Some(guest_id) => Some(Principal::guest_with_id(Some(guest_id), display_name)?),
                    None => Some(Principal::guest(display_name)?),
                }
            } else {
                Some(state.auth.authenticate(credential).await?)
            };
            let (room, session) = state
                .rooms
                .authenticate(&request.room_id, principal, None)
                .await?;
            if request.operation == "room.enter" {
                json!(room.info().await)
            } else {
                execute(
                    &room,
                    &Arc::new(RwLock::new(session)),
                    None,
                    &request.operation,
                    request.data,
                )
                .await?
            }
        }
    };
    Ok(json_response(
        StatusCode::OK,
        json!({ "version": 2, "data": data }),
    ))
}

fn decode_rpc<T: serde::de::DeserializeOwned>(data: Value) -> Result<T, LivehouseError> {
    serde_json::from_value(data).map_err(|_| LivehouseError::invalid("RPC 数据格式错误"))
}

fn check_internal_token(state: &AppState, headers: &HeaderMap) -> Result<(), LivehouseError> {
    let Some(expected) = &state.internal_token else {
        return Ok(());
    };
    let authorized = headers
        .get(http::header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("Bearer "))
        .is_some_and(|token| token.as_bytes().ct_eq(expected.as_bytes()).into());
    if authorized {
        Ok(())
    } else {
        Err(LivehouseError::new(
            ErrorCode::Unauthorized,
            "内部 API 鉴权失败",
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn guest_entry_limit_is_per_ip() {
        let limiter = EntryLimiter::default();
        for _ in 0..10 {
            assert!(limiter.allow("guest:one".into(), 10));
        }
        assert!(!limiter.allow("guest:one".into(), 10));
        assert!(limiter.allow("guest:two".into(), 10));
    }

    #[tokio::test]
    async fn guest_password_pick_and_remove_flow() {
        use std::io::{Read, Write};

        use crate::{
            model::{Role, UserKind},
            policy::{hash_room_password, PolicyClient},
            store::MemoryStore,
        };

        let room_id = "room-pw";
        let password_hash = hash_room_password(room_id, "secret");
        let policy_body = json!({
            "roomId": room_id,
            "status": "active",
            "name": "Password Room",
            "description": "",
            "visibility": "public",
            "allowGuests": false,
            "passwordHash": password_hash,
            "maxMembers": 100,
            "owner": "account:owner",
            "admins": [],
            "members": [{ "subject": "account:owner", "role": "owner" }],
            "aclVersion": 1,
            "updatedAt": 1
        })
        .to_string();

        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { break };
                let mut buffer = [0; 2048];
                let _ = stream.read(&mut buffer);
                let response = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    policy_body.len(),
                    policy_body
                );
                let _ = stream.write_all(response.as_bytes());
            }
        });

        let policies = Arc::new(PolicyClient::new(
            format!("http://{address}"),
            None,
            30,
            300,
        ));
        let store = Arc::new(MemoryStore::default());
        let rooms = Arc::new(RoomManager::new(
            store,
            policies,
            "node-a".into(),
            100,
            4,
            true,
            1000,
        ));

        let ws_principal =
            Principal::guest_with_id(Some("guestid12345678".into()), Some("昵称小明".into()))
                .unwrap();
        let (room, session) = rooms
            .authenticate(room_id, Some(ws_principal), Some("secret"))
            .await
            .unwrap();
        assert_eq!(session.subject, "guest:guestid12345678");
        assert_eq!(session.user.name, "昵称小明");
        assert_eq!(session.role, Role::Member);
        assert_eq!(session.user.kind, UserKind::Guest);
        room.join(1, session.clone()).await.unwrap();
        let session1 = Arc::new(RwLock::new(session));

        for (track_id, name) in [("track-one", "第一首"), ("track-two", "第二首")] {
            let payload = json!({
                "song": { "id": track_id, "source": "qq", "name": name, "durationMs": 60_000 },
                "user": { "name": "昵称小明" }
            });
            let track_user_name = payload
                .get("user")
                .and_then(|u| u.get("name"))
                .and_then(Value::as_str)
                .map(str::to_owned);
            let guest_id = Some("guestid12345678".to_owned());
            let principal = match guest_id {
                Some(guest_id) => Principal::guest_with_id(Some(guest_id), track_user_name),
                None => Principal::guest(track_user_name),
            }
            .unwrap();
            let (rpc_room, rpc_session) = rooms
                .authenticate(room_id, Some(principal), None)
                .await
                .unwrap();
            execute(
                &rpc_room,
                &Arc::new(RwLock::new(rpc_session)),
                None,
                "queue.enqueue",
                payload,
            )
            .await
            .unwrap();
        }

        assert_eq!(
            room.playback().await.song.unwrap().id,
            "track-one".to_owned()
        );
        let queued = room.queue().await.queue.items;
        assert_eq!(queued.len(), 1);
        assert_eq!(queued[0].song.id, "track-two");
        assert_eq!(queued[0].user.name, "昵称小明");

        let other_principal =
            Principal::guest_with_id(Some("otherguest123".into()), Some("另一位游客".into()))
                .unwrap();
        let (other_room, other_session) = rooms
            .authenticate(room_id, Some(other_principal), Some("secret"))
            .await
            .unwrap();
        assert_eq!(other_session.subject, "guest:otherguest123");
        other_room.join(2, other_session.clone()).await.unwrap();

        let remove_req = json!({ "id": "track-two", "source": "qq" });
        let err = execute(
            &other_room,
            &Arc::new(RwLock::new(other_session)),
            Some(2),
            "queue.remove",
            remove_req.clone(),
        )
        .await
        .unwrap_err();
        assert_eq!(err.code, ErrorCode::Forbidden);

        execute(&room, &session1, Some(1), "queue.remove", remove_req)
            .await
            .unwrap();
        assert!(room.queue().await.queue.items.is_empty());
    }
}
