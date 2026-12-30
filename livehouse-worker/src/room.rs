use std::{
    collections::{HashMap, HashSet},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::Duration,
};

use serde_json::{json, Value};
use subtle::ConstantTimeEq;
use tokio::sync::{broadcast, Mutex, RwLock};

use crate::{
    auth::Principal,
    model::{
        now_ms, ChatData, LikeResult, MembersData, PersistedRoom, PickResult, PlayMode,
        PlaybackAnchor, PlaybackData, PlaybackStatus, QueueOperation, QueueSnapshot, Role,
        RoomInfo, RoomSnapshot, SettingsData, SongRef, Track, User, UserKind, Visibility,
        VoteResult, CHAT_HISTORY_LIMIT,
    },
    policy::{hash_room_password, RoomPolicy, SharedPolicyClient},
    protocol::{event, ErrorCode, LivehouseError},
    store::StateStore,
};

const BROADCAST_CAPACITY: usize = 128;
const MAX_LAGGED_ROOM_EVENTS: u32 = 3;
pub const EMPTY_ROOM_GRACE_MS: u64 = 5 * 60 * 1000;
const PUBLIC_SESSION_MS: u64 = 6 * 60 * 60 * 1000;
const PRIVATE_SESSION_MS: u64 = 60 * 60 * 1000;

#[derive(Clone, Debug)]
pub struct Session {
    pub subject: String,
    pub user: User,
    pub role: Role,
    pub expires_at: u64,
}

impl Session {
    fn from_principal(principal: Principal, role: Role, visibility: Visibility) -> Self {
        let ttl = if visibility == Visibility::Private {
            PRIVATE_SESSION_MS
        } else {
            PUBLIC_SESSION_MS
        };
        Self {
            subject: principal.subject,
            user: User {
                name: principal.name,
                avatar: principal.avatar,
                kind: if principal.kind == "account" {
                    UserKind::Account
                } else {
                    UserKind::Guest
                },
                member_id: None,
            },
            role,
            expires_at: now_ms().saturating_add(ttl),
        }
    }
}

pub struct Room {
    id: String,
    node_id: String,
    store: Arc<dyn StateStore>,
    state: RwLock<PersistedRoom>,
    policy: RwLock<RoomPolicy>,
    members: RwLock<HashMap<u64, Session>>,
    mutation: Mutex<()>,
    events: broadcast::Sender<Arc<str>>,
    closed: AtomicBool,
    last_active_ms: Mutex<u64>,
    max_members: usize,
    max_connections_per_subject: usize,
    private_idle_ttl_ms: u64,
}

impl Room {
    fn new(
        mut state: PersistedRoom,
        policy: RoomPolicy,
        node_id: String,
        store: Arc<dyn StateStore>,
        max_members: usize,
        max_connections_per_subject: usize,
        private_idle_ttl_ms: u64,
    ) -> Self {
        state.name = policy.name.clone();
        state.description = policy.description.clone();
        state.visibility = policy.visibility;
        state.ultimate = policy.ultimate;
        if let Some(current) = state.current.as_mut() {
            current.voters.clear();
        }
        state.normalize_queue();
        let max_members = max_members.min(policy.max_members);
        let (events, _) = broadcast::channel(BROADCAST_CAPACITY);
        Self {
            id: state.id.clone(),
            node_id,
            store,
            state: RwLock::new(state),
            policy: RwLock::new(policy),
            members: RwLock::new(HashMap::new()),
            mutation: Mutex::new(()),
            events,
            closed: AtomicBool::new(false),
            last_active_ms: Mutex::new(now_ms()),
            max_members,
            max_connections_per_subject,
            private_idle_ttl_ms,
        }
    }

    pub fn is_closed(&self) -> bool {
        self.closed.load(Ordering::Acquire)
    }
    pub async fn info(&self) -> RoomInfo {
        self.state.read().await.info()
    }

    async fn members_data(&self) -> MembersData {
        let members = self.members.read().await;
        let mut unique = HashMap::<String, User>::new();
        for session in members.values() {
            unique
                .entry(session.subject.clone())
                .or_insert_with(|| session.user.clone());
        }
        let mut users: Vec<_> = unique.into_values().collect();
        users.sort_by(|left, right| {
            left.name
                .cmp(&right.name)
                .then(left.member_id.cmp(&right.member_id))
        });
        let subjects = members
            .values()
            .map(|member| member.subject.clone())
            .collect::<HashSet<_>>();
        MembersData {
            users,
            online_count: subjects.len() as u64,
        }
    }

    pub async fn snapshot(&self) -> RoomSnapshot {
        let state = self.state.read().await;
        let members = self.members_data().await;
        RoomSnapshot {
            revision: state.revision,
            room: state.info(),
            queue: state.queue(),
            playback: state.playback_at(now_ms()),
            members,
            settings: SettingsData {
                play_mode: state.play_mode,
            },
            chat: state.chat.iter().cloned().collect(),
            server_time_ms: now_ms(),
        }
    }
    pub async fn queue(&self) -> QueueSnapshot {
        let state = self.state.read().await;
        QueueSnapshot {
            revision: state.revision,
            queue: state.queue(),
        }
    }
    pub async fn queue_checksum(&self) -> String {
        self.state.read().await.queue_checksum.clone()
    }
    pub async fn playback(&self) -> PlaybackData {
        self.state.read().await.playback_at(now_ms())
    }
    pub async fn settings(&self) -> SettingsData {
        SettingsData {
            play_mode: self.state.read().await.play_mode,
        }
    }
    pub async fn members(&self) -> MembersData {
        self.members_data().await
    }

    async fn mutate<T, F>(&self, mutate: F) -> Result<T, LivehouseError>
    where
        F: FnOnce(&mut PersistedRoom, u64) -> Result<(T, Vec<Value>), LivehouseError>,
    {
        let _mutation = self.mutation.lock().await;
        if self.is_closed() {
            return Err(LivehouseError::new(
                ErrorCode::LeaseLost,
                "房间已迁移，请重新连接",
            ));
        }
        let (result, next, events) = {
            let mut state = self.state.write().await;
            let expected = state.revision;
            let revision = expected.saturating_add(1);
            let (result, events) = mutate(&mut state, revision)?;
            state.revision = revision;
            (result, state.clone(), events)
        };
        let committed = match self
            .store
            .commit(&next, next.revision.saturating_sub(1), &self.node_id)
            .await
        {
            Ok(committed) => committed,
            Err(error) => {
                self.lose_lease();
                return Err(LivehouseError::unavailable(format!(
                    "房间状态持久化失败: {error}"
                )));
            }
        };
        if !committed {
            self.lose_lease();
            return Err(LivehouseError::new(
                ErrorCode::LeaseLost,
                "房间租约已失效，请重新连接",
            ));
        }
        for event in events {
            self.broadcast(event);
        }
        Ok(result)
    }

    fn broadcast(&self, message: Value) {
        let _ = self.events.send(Arc::<str>::from(message.to_string()));
    }
    fn lose_lease(&self) {
        if !self.closed.swap(true, Ordering::AcqRel) {
            self.broadcast(event(
                "room.closed",
                json!({ "reason": "lease_lost", "message": "房间已迁移，请重新连接" }),
            ));
        }
    }
    fn revoke(&self, member_id: u64, reason: &str) {
        self.broadcast(event("session.revoked", json!({ "memberId": member_id, "reason": reason, "message": "房间会话已失效，请重新认证" })));
    }

    pub async fn join(
        &self,
        member_id: u64,
        mut session: Session,
    ) -> Result<(broadcast::Receiver<Arc<str>>, RoomSnapshot), LivehouseError> {
        if session.expires_at <= now_ms() {
            return Err(LivehouseError::new(
                ErrorCode::Unauthenticated,
                "房间会话已过期",
            ));
        }
        let receiver = self.events.subscribe();
        {
            let members = self.members.read().await;
            if members.len() >= self.max_members && !members.contains_key(&member_id) {
                return Err(LivehouseError::new(
                    ErrorCode::RateLimited,
                    "房间成员已达到上限",
                ));
            }
            if members
                .values()
                .filter(|current| current.subject == session.subject)
                .count()
                >= self.max_connections_per_subject
            {
                return Err(LivehouseError::new(
                    ErrorCode::RateLimited,
                    "同一账号的连接数已达到上限",
                ));
            }
        }
        session.user.member_id = Some(member_id);
        self.members.write().await.insert(member_id, session);
        let population = self.members.read().await.len() as u64;
        let revision = self.state.read().await.revision.saturating_add(1);
        let members = self.members_data().await;
        let result = self
            .mutate(move |state, _| {
                state.population = population;
                Ok((
                    (),
                    vec![event(
                        "members.changed",
                        json!({ "revision": revision, "members": members }),
                    )],
                ))
            })
            .await;
        if let Err(error) = result {
            self.members.write().await.remove(&member_id);
            return Err(error);
        }
        *self.last_active_ms.lock().await = now_ms();
        Ok((receiver, self.snapshot().await))
    }

    pub async fn leave(&self, member_id: u64) {
        if self.members.write().await.remove(&member_id).is_none() || self.is_closed() {
            return;
        }
        let population = self.members.read().await.len() as u64;
        let revision = self.state.read().await.revision.saturating_add(1);
        let members = self.members_data().await;
        let _ = self
            .mutate(move |state, _| {
                state.population = population;
                Ok((
                    (),
                    vec![event(
                        "members.changed",
                        json!({ "revision": revision, "members": members }),
                    )],
                ))
            })
            .await;
        *self.last_active_ms.lock().await = now_ms();
    }

    pub async fn reauthenticate(
        &self,
        member_id: u64,
        mut session: Session,
        expected_subject: &str,
    ) -> Result<Session, LivehouseError> {
        if session.subject != expected_subject {
            return Err(LivehouseError::new(
                ErrorCode::Forbidden,
                "私有房间会话不能更换账号",
            ));
        }
        session.user.member_id = Some(member_id);
        let mut members = self.members.write().await;
        if !members.contains_key(&member_id) {
            return Err(LivehouseError::not_found("成员已离开房间"));
        }
        members.insert(member_id, session.clone());
        Ok(session)
    }

    pub async fn update_user(
        &self,
        member_id: u64,
        user: User,
    ) -> Result<MembersData, LivehouseError> {
        let mut members = self.members.write().await;
        let Some(session) = members.get_mut(&member_id) else {
            return Err(LivehouseError::not_found("成员已离开房间"));
        };
        if session.user.kind != UserKind::Guest {
            return Err(LivehouseError::new(
                ErrorCode::Forbidden,
                "账号资料请通过账号接口修改",
            ));
        }
        session.user = user;
        drop(members);
        let revision = self.state.read().await.revision.saturating_add(1);
        let members = self.members_data().await;
        self.mutate(move |_state, _| {
            Ok((
                members.clone(),
                vec![event(
                    "members.changed",
                    json!({ "revision": revision, "members": members }),
                )],
            ))
        })
        .await
    }

    pub async fn enqueue(
        &self,
        mut track: Track,
        session: &Session,
    ) -> Result<PickResult, LivehouseError> {
        track.user = session.user.clone();
        track.pick_subject = session.subject.clone();
        let result = PickResult {
            id: track.song.id.clone(),
            name: track.song.name.clone(),
            artist: if track.song.artist.is_empty() {
                "unknown".to_owned()
            } else {
                track.song.artist.clone()
            },
            source: track.song.source,
        };
        let now = now_ms();
        self.mutate(move |state, revision| {
            if state.current.iter().chain(state.queue.iter()).any(|queued| queued.key() == track.key()) {
                return Err(LivehouseError::conflict("重复点歌"));
            }
            let starts_playing = state.current.is_none();
            if !starts_playing && !state.ultimate && state.queue.len() >= 10 {
                return Err(LivehouseError::conflict("已超过最大点歌数量10首，请稍后再试"));
            }
            track.queued_at_ms = now;
            let mut events = Vec::new();
            if starts_playing {
                state.playback = PlaybackAnchor { status: PlaybackStatus::Playing, started_at_ms: now.saturating_add(200), position_ms: 0 };
                state.current = Some(track);
            } else {
                let item = track.queue_item();
                state.queue.push_back(track);
                state.normalize_queue();
                events.push(event("queue.changed", json!({ "revision": revision, "operation": QueueOperation::Add { item }, "checksum": state.queue_checksum })));
            }
            if starts_playing {
                events.push(event("playback.changed", json!({ "revision": revision, "playback": state.playback_at(now) })));
            }
            Ok((result.clone(), events))
        }).await
    }

    pub async fn remove(
        &self,
        reference: SongRef,
        session: &Session,
    ) -> Result<Track, LivehouseError> {
        self.mutate(move |state, revision| {
            let index = state.queue.iter().position(|track| track.song.id == reference.id && track.song.source == reference.source)
                .ok_or_else(|| LivehouseError::not_found("未找到要删除的音乐"))?;
            let allowed = session.role.can_manage() || (!session.subject.is_empty() && state.queue[index].pick_subject == session.subject);
            if !allowed { return Err(LivehouseError::new(ErrorCode::Forbidden, "只能删除自己点的音乐")); }
            let removed = state.queue.remove(index).expect("queue index checked");
            state.normalize_queue();
            let operation = QueueOperation::Remove { key: removed.song_ref() };
            Ok((removed, vec![event("queue.changed", json!({ "revision": revision, "operation": operation, "checksum": state.queue_checksum }))]))
        }).await
    }

    pub async fn like(&self, reference: SongRef) -> Result<LikeResult, LivehouseError> {
        self.mutate(move |state, revision| {
            let track = state.queue.iter_mut().find(|track| track.song.id == reference.id && track.song.source == reference.source)
                .ok_or_else(|| LivehouseError::not_found("未找到对应音乐"))?;
            track.likes = track.likes.saturating_add(1);
            let likes = track.likes;
            let result = LikeResult { id: reference.id.clone(), source: reference.source, name: track.song.name.clone(), likes };
            state.normalize_queue();
            Ok((result, vec![event("queue.changed", json!({ "revision": revision, "operation": QueueOperation::Like { key: reference, likes }, "checksum": state.queue_checksum }))]))
        }).await
    }

    pub async fn vote(&self, subject: String) -> Result<VoteResult, LivehouseError> {
        let eligible = {
            let members = self.members.read().await;
            members
                .values()
                .filter(|member| !matches!(member.user.kind, UserKind::System | UserKind::ApiKey))
                .map(|member| member.subject.clone())
                .collect::<HashSet<_>>()
                .len() as u64
        };
        let now = now_ms();
        self.mutate(move |state, revision| {
            let required = ((eligible.max(1) + 2) / 3).max(1);
            let current = state.current.as_mut().ok_or_else(|| LivehouseError::not_found("当前没有播放音乐"))?;
            if !current.voters.insert(subject) { return Err(LivehouseError::conflict("您已经投过票了")); }
            let votes = current.voters.len() as u64;
            let skipped = votes >= required;
            if skipped { let random_index = random_queue_index(state); state.advance(now, random_index); }
            let result = VoteResult { current_votes: votes, required_votes: required, skipped };
            let mut events = Vec::new();
            if skipped {
                if let Some(current) = state.current.as_ref() {
                    events.push(event("queue.changed", json!({ "revision": revision, "operation": QueueOperation::Remove { key: current.song_ref() }, "checksum": state.queue_checksum })));
                }
                events.push(event("playback.changed", json!({ "revision": revision, "playback": state.playback_at(now) })));
            }
            Ok((result, events))
        }).await
    }

    pub async fn set_play_mode(
        &self,
        mode: PlayMode,
        session: &Session,
    ) -> Result<SettingsData, LivehouseError> {
        if !session.role.can_manage() {
            return Err(LivehouseError::new(
                ErrorCode::Forbidden,
                "只有房主或管理员可以修改队列设置",
            ));
        }
        self.mutate(move |state, revision| {
            state.play_mode = mode;
            let settings = SettingsData { play_mode: mode };
            Ok((
                settings.clone(),
                vec![event(
                    "settings.changed",
                    json!({ "revision": revision, "settings": settings }),
                )],
            ))
        })
        .await
    }

    pub async fn chat(&self, user: User, content: String) -> Result<ChatData, LivehouseError> {
        let content = content.trim().to_owned();
        if content.is_empty() || content.chars().count() > 500 {
            return Err(LivehouseError::invalid("聊天内容长度必须为 1–500 个字符"));
        }
        self.mutate(move |state, revision| {
            let message = ChatData {
                content,
                user,
                sent_at_ms: now_ms(),
            };
            state.chat.push_back(message.clone());
            while state.chat.len() > CHAT_HISTORY_LIMIT {
                state.chat.pop_front();
            }
            Ok((
                message.clone(),
                vec![event(
                    "chat.created",
                    json!({ "revision": revision, "message": message }),
                )],
            ))
        })
        .await
    }

    pub async fn advance_if_expired(&self) -> Result<(), LivehouseError> {
        let expired = {
            let mut preview = self.state.read().await.clone();
            preview.finish_expired(now_ms())
        };
        if !expired || self.is_closed() {
            return Ok(());
        }
        self.mutate(|state, revision| {
            let now = now_ms();
            if !state.finish_expired(now) { return Ok(((), Vec::new())); }
            let mut events = Vec::new();
            if let Some(current) = state.current.as_ref() {
                events.push(event("queue.changed", json!({ "revision": revision, "operation": QueueOperation::Remove { key: current.song_ref() }, "checksum": state.queue_checksum })));
            }
            events.push(event("playback.changed", json!({ "revision": revision, "playback": state.playback_at(now) })));
            Ok(((), events))
        }).await
    }

    pub async fn expire_sessions(&self) {
        let now = now_ms();
        let expired: Vec<u64> = self
            .members
            .read()
            .await
            .iter()
            .filter(|(_, session)| session.expires_at <= now)
            .map(|(id, _)| *id)
            .collect();
        for member_id in expired {
            self.revoke(member_id, "session_expired");
        }
    }

    pub async fn apply_policy(&self, policy: RoomPolicy) {
        if policy.status != "active" {
            self.close("room_deleted", "房间已删除");
            return;
        }
        let old_version = self.policy.read().await.acl_version;
        *self.policy.write().await = policy.clone();
        {
            let mut state = self.state.write().await;
            state.name = policy.name.clone();
            state.description = policy.description.clone();
            state.visibility = policy.visibility;
            state.ultimate = policy.ultimate;
        }
        let mut members = self.members.write().await;
        for session in members.values_mut() {
            session.role = policy.role(&session.subject);
        }
        drop(members);
        if old_version != policy.acl_version {
            self.broadcast(event(
                "sync.required",
                json!({ "reason": "policy_changed" }),
            ));
        }
    }

    pub fn close(&self, reason: &str, message: &str) {
        if !self.closed.swap(true, Ordering::AcqRel) {
            self.broadcast(event(
                "room.closed",
                json!({ "reason": reason, "message": message }),
            ));
        }
    }

    pub async fn is_expired(&self) -> bool {
        let policy = self.policy.read().await;
        if policy.ultimate {
            return false;
        }
        let ttl = if policy.visibility == Visibility::Private {
            self.private_idle_ttl_ms
        } else {
            EMPTY_ROOM_GRACE_MS
        };
        self.members.read().await.is_empty()
            && now_ms().saturating_sub(*self.last_active_ms.lock().await) > ttl
    }
}

fn random_queue_index(state: &PersistedRoom) -> Option<usize> {
    if state.play_mode == PlayMode::Random && !state.queue.is_empty() {
        Some(rand::random_range(0..state.queue.len()))
    } else {
        None
    }
}

pub struct RoomManager {
    rooms: RwLock<HashMap<String, Arc<Room>>>,
    store: Arc<dyn StateStore>,
    policies: SharedPolicyClient,
    node_id: String,
    max_members: usize,
    max_connections_per_subject: usize,
    private_idle_ttl_ms: u64,
}

impl RoomManager {
    pub fn new(
        store: Arc<dyn StateStore>,
        policies: SharedPolicyClient,
        node_id: String,
        max_members: usize,
        max_connections_per_subject: usize,
        _allow_guests: bool,
        private_idle_ttl_ms: u64,
    ) -> Self {
        Self {
            rooms: RwLock::new(HashMap::new()),
            store,
            policies,
            node_id,
            max_members,
            max_connections_per_subject,
            private_idle_ttl_ms,
        }
    }

    pub async fn get(
        &self,
        room_id: &str,
        policy: RoomPolicy,
    ) -> Result<Arc<Room>, LivehouseError> {
        if policy.status != "active" {
            return Err(LivehouseError::not_found("房间不存在或需要邀请"));
        }
        if let Some(room) = self.rooms.read().await.get(room_id) {
            if !room.is_closed() {
                room.apply_policy(policy).await;
                return Ok(room.clone());
            }
        }
        let mut attempts = 0;
        loop {
            let state = self
                .store
                .acquire(room_id, &self.node_id)
                .await
                .map_err(|error| LivehouseError::unavailable(error.to_string()))?;
            let state = match state {
                Some(state) => Some(state),
                None if self
                    .store
                    .get_room(room_id)
                    .await
                    .map_err(|error| LivehouseError::unavailable(error.to_string()))?
                    .is_none() =>
                {
                    let room = PersistedRoom::new(
                        room_id.to_owned(),
                        policy.name.clone(),
                        policy.description.clone(),
                        policy.visibility,
                        policy.ultimate,
                    );
                    if self
                        .store
                        .create_room(&room)
                        .await
                        .map_err(|error| LivehouseError::unavailable(error.to_string()))?
                    {
                        Some(room)
                    } else {
                        None
                    }
                }
                None => None,
            };
            if let Some(mut state) = state {
                state.population = 0;
                let room = Arc::new(Room::new(
                    state,
                    policy,
                    self.node_id.clone(),
                    self.store.clone(),
                    self.max_members,
                    self.max_connections_per_subject,
                    self.private_idle_ttl_ms,
                ));
                let mut rooms = self.rooms.write().await;
                if let Some(existing) = rooms.get(room_id) {
                    if !existing.is_closed() {
                        self.store.release(room_id, &self.node_id).await.ok();
                        return Ok(existing.clone());
                    }
                }
                rooms.insert(room_id.to_owned(), room.clone());
                return Ok(room);
            }
            attempts += 1;
            if attempts >= 24 {
                return Err(LivehouseError::unavailable("房间正在故障接管，请稍后重试"));
            }
            tokio::time::sleep(Duration::from_millis(500)).await;
        }
    }

    pub async fn authenticate(
        &self,
        room_id: &str,
        principal: Option<Principal>,
        password: Option<&str>,
    ) -> Result<(Arc<Room>, Session), LivehouseError> {
        let policy = self.policies.get(room_id).await?;
        if policy.status != "active" {
            return Err(LivehouseError::not_found("房间不存在"));
        }
        let principal = match principal {
            Some(p) => p,
            None => Principal::guest(None)?,
        };
        let stored_member = policy.is_explicit_member(&principal.subject);
        if let Some(pw) = password {
            if !policy.password_hash.is_empty() {
                if !stored_member {
                    let hash = hash_room_password(room_id, pw);
                    let matches: bool = hash
                        .as_bytes()
                        .ct_eq(policy.password_hash.as_bytes())
                        .into();
                    if !matches {
                        return Err(LivehouseError::new(
                            ErrorCode::Forbidden,
                            if pw.is_empty() {
                                "请输入房间密码"
                            } else {
                                "房间密码错误"
                            },
                        ));
                    }
                }
            } else if policy.visibility == Visibility::Private && !stored_member {
                return Err(LivehouseError::not_found("房间不存在或需要邀请"));
            }
        }
        let role = policy.role(&principal.subject);
        let room = self.get(room_id, policy.clone()).await?;
        let session = Session::from_principal(principal, role, policy.visibility);
        Ok((room, session))
    }

    pub async fn ensure(&self, room_id: &str) -> Result<Arc<Room>, LivehouseError> {
        let policy = self.policies.get(room_id).await?;
        self.get(room_id, policy).await
    }

    pub async fn refresh_policy(&self, room_id: &str) -> Result<(), LivehouseError> {
        self.policies.invalidate(room_id).await;
        let policy = self.policies.refresh(room_id).await?;
        if let Some(room) = self.rooms.read().await.get(room_id).cloned() {
            room.apply_policy(policy).await;
        }
        Ok(())
    }

    pub async fn list(&self) -> Result<Vec<RoomInfo>, LivehouseError> {
        let stored = self
            .store
            .list_rooms()
            .await
            .map_err(|error| LivehouseError::unavailable(error.to_string()))?;
        let loaded = self.rooms.read().await;
        let mut rooms = Vec::with_capacity(stored.len());
        for state in stored {
            if let Some(room) = loaded.get(&state.id) {
                rooms.push(room.info().await);
            } else {
                rooms.push(state.info());
            }
        }
        rooms.sort_by(|left, right| left.create_time.cmp(&right.create_time));
        Ok(rooms)
    }

    pub async fn tick(&self) {
        let rooms = self
            .rooms
            .read()
            .await
            .values()
            .cloned()
            .collect::<Vec<_>>();
        for room in rooms {
            if let Err(error) = room.advance_if_expired().await {
                tracing::warn!(room_id = room.id, %error, "advance playback");
            }
            room.expire_sessions().await;
        }
    }

    pub async fn refresh_policies(&self) {
        let rooms = self
            .rooms
            .read()
            .await
            .values()
            .cloned()
            .collect::<Vec<_>>();
        for room in rooms {
            match self.policies.refresh(&room.id).await {
                Ok(policy) => room.apply_policy(policy).await,
                Err(error) if error.code == ErrorCode::NotFound => {
                    room.close("room_deleted", "房间已删除")
                }
                Err(error) => tracing::warn!(room_id = room.id, %error, "refresh room policy"),
            }
        }
    }

    pub async fn renew_leases(&self) {
        let rooms = self
            .rooms
            .read()
            .await
            .values()
            .cloned()
            .collect::<Vec<_>>();
        for room in &rooms {
            match self.store.renew(&room.id, &self.node_id).await {
                Ok(true) => {}
                Ok(false) => room.lose_lease(),
                Err(error) => {
                    tracing::error!(room_id = room.id, %error, "renew room lease");
                    room.lose_lease();
                }
            }
        }
        let mut loaded = self.rooms.write().await;
        let closed = loaded
            .iter()
            .filter(|(_, room)| room.is_closed())
            .map(|(id, _)| id.clone())
            .collect::<Vec<_>>();
        for id in closed {
            loaded.remove(&id);
        }
        let mut expired = Vec::new();
        for (id, room) in loaded.iter() {
            if room.is_expired().await {
                expired.push(id.clone());
            }
        }
        for id in expired {
            if let Some(room) = loaded.remove(&id) {
                room.lose_lease();
                let _ = self.store.delete_room(&id, &self.node_id).await;
            }
        }
    }

    pub async fn delete_room(&self, room_id: &str) -> Result<(), LivehouseError> {
        self.policies.invalidate(room_id).await;
        if let Some(room) = self.rooms.write().await.remove(room_id) {
            room.close("room_deleted", "房间已删除");
        }
        self.store
            .delete_room(room_id, &self.node_id)
            .await
            .map_err(|error| LivehouseError::unavailable(error.to_string()))
    }

    pub async fn shutdown(&self) {
        let rooms = self
            .rooms
            .write()
            .await
            .drain()
            .map(|(_, room)| room)
            .collect::<Vec<_>>();
        for room in rooms {
            room.lose_lease();
            let _ = self.store.release(&room.id, &self.node_id).await;
        }
    }
}

pub fn lag_is_fatal(lagged: u32) -> bool {
    lagged >= MAX_LAGGED_ROOM_EVENTS
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{
        model::{Song, Source},
        policy::PolicyMember,
        store::MemoryStore,
    };
    use std::collections::HashSet;

    fn track(id: &str) -> Track {
        Track {
            song: Song {
                id: id.to_owned(),
                source: Source::Qq,
                name: id.to_owned(),
                duration_ms: 60_000,
                ..Song::default()
            },
            user: User::default(),
            pick_subject: String::new(),
            likes: 0,
            queued_at_ms: 0,
            voters: HashSet::new(),
        }
    }
    fn policy() -> RoomPolicy {
        RoomPolicy {
            room_id: "room".into(),
            status: "active".into(),
            name: "room".into(),
            description: String::new(),
            visibility: Visibility::Public,
            allow_guests: true,
            password_hash: String::new(),
            max_members: 100,
            ultimate: true,
            owner: "account:owner".into(),
            admins: vec![],
            members: vec![PolicyMember {
                subject: "account:owner".into(),
                role: Role::Owner,
            }],
            acl_version: 1,
            updated_at: 1,
        }
    }
    fn session(id: u64, subject: &str, kind: UserKind, role: Role) -> Session {
        Session {
            subject: subject.into(),
            user: User {
                name: subject.into(),
                avatar: String::new(),
                kind,
                member_id: Some(id),
            },
            role,
            expires_at: now_ms() + 10000,
        }
    }
    async fn room() -> (Arc<MemoryStore>, Arc<Room>) {
        let store = Arc::new(MemoryStore::default());
        let state = PersistedRoom::new(
            "room".into(),
            "room".into(),
            String::new(),
            Visibility::Public,
            true,
        );
        store.create_room(&state).await.unwrap();
        store.acquire("room", "node-a").await.unwrap();
        (
            store.clone(),
            Arc::new(Room::new(
                state,
                policy(),
                "node-a".into(),
                store,
                2,
                4,
                1000,
            )),
        )
    }
    #[tokio::test]
    async fn queue_and_playback_are_persisted() {
        let (store, room) = room().await;
        let member = session(1, "account:owner", UserKind::Account, Role::Owner);
        room.enqueue(track("one"), &member).await.unwrap();
        room.enqueue(track("two"), &member).await.unwrap();
        assert_eq!(room.queue().await.queue.items.len(), 1);
        assert_eq!(room.playback().await.song.unwrap().id, "one");
        let saved = store.get_room("room").await.unwrap().unwrap();
        assert_eq!(saved.revision, 2);
        assert_eq!(saved.queue.len(), 1);
    }
    #[tokio::test]
    async fn stale_writer_is_fenced() {
        let (store, room) = room().await;
        store.release("room", "node-a").await.unwrap();
        let error = room
            .enqueue(
                track("one"),
                &session(1, "account:owner", UserKind::Account, Role::Owner),
            )
            .await
            .unwrap_err();
        assert_eq!(error.code, ErrorCode::LeaseLost);
        assert!(room.is_closed());
        assert!(store
            .get_room("room")
            .await
            .unwrap()
            .unwrap()
            .queue
            .is_empty());
    }
    #[tokio::test]
    async fn rejects_room_overflow() {
        let (_, room) = room().await;
        room.join(1, session(1, "guest:1", UserKind::Guest, Role::Guest))
            .await
            .unwrap();
        room.join(2, session(2, "guest:2", UserKind::Guest, Role::Guest))
            .await
            .unwrap();
        let error = room
            .join(3, session(3, "guest:3", UserKind::Guest, Role::Guest))
            .await
            .unwrap_err();
        assert_eq!(error.code, ErrorCode::RateLimited);
    }
    #[tokio::test]
    async fn policy_refresh_keeps_guest_when_room_becomes_private() {
        let (_, room) = room().await;
        let (mut events, _) = room
            .join(1, session(1, "guest:1", UserKind::Guest, Role::Guest))
            .await
            .unwrap();
        let mut policy = policy();
        policy.visibility = Visibility::Private;
        policy.allow_guests = false;
        policy.acl_version = 2;
        room.apply_policy(policy).await;
        let mut revoked = false;
        while let Ok(raw) = events.try_recv() {
            let message: Value = serde_json::from_str(&raw).unwrap();
            revoked |= message["type"] == "session.revoked" && message["data"]["memberId"] == 1;
        }
        assert!(!revoked);
        assert_eq!(
            room.members.read().await.get(&1).unwrap().role,
            Role::Member
        );
    }

    #[tokio::test]
    async fn guest_can_remove_only_own_pick() {
        let (_, room) = room().await;
        let owner = session(1, "account:owner", UserKind::Account, Role::Owner);
        let guest = session(2, "guest:abcdefgh", UserKind::Guest, Role::Member);
        room.enqueue(track("one"), &owner).await.unwrap();
        room.enqueue(track("two"), &owner).await.unwrap();
        room.enqueue(track("three"), &guest).await.unwrap();

        let err = room
            .remove(
                SongRef {
                    id: "two".into(),
                    source: Source::Qq,
                },
                &guest,
            )
            .await
            .unwrap_err();
        assert_eq!(err.code, ErrorCode::Forbidden);

        assert!(room
            .remove(
                SongRef {
                    id: "three".into(),
                    source: Source::Qq,
                },
                &guest,
            )
            .await
            .is_ok());
        assert!(room
            .remove(
                SongRef {
                    id: "two".into(),
                    source: Source::Qq,
                },
                &owner,
            )
            .await
            .is_ok());
    }

    #[test]
    fn room_password_hash_is_lowercase_hex_sha256() {
        assert_eq!(
            hash_room_password("room", "secret"),
            "827dee34721ee8dfc4d24207cf81bb560e92e089e404f4212d266f66bbc46083"
        );
    }

    #[tokio::test]
    async fn authenticate_enforces_password_and_guest_rules() {
        use crate::policy::PolicyClient;
        use std::io::{Read, Write};
        use std::sync::Mutex as StdMutex;

        let shared_policy = Arc::new(StdMutex::new(policy()));
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server_policy = shared_policy.clone();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(mut stream) = stream else { break };
                let mut buffer = [0; 2048];
                let _ = stream.read(&mut buffer);
                let body = serde_json::to_string(&*server_policy.lock().unwrap()).unwrap();
                let response = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                    body.len(),
                    body
                );
                let _ = stream.write_all(response.as_bytes());
            }
        });
        let policies = Arc::new(PolicyClient::new(format!("http://{address}"), None, 0, 300));
        let store = Arc::new(MemoryStore::default());
        let manager = RoomManager::new(store, policies, "node-a".into(), 100, 4, true, 1000);

        {
            let mut p = shared_policy.lock().unwrap();
            p.password_hash = hash_room_password("room", "secret");
            p.members.push(PolicyMember {
                subject: "account:member".into(),
                role: Role::Member,
            });
        }

        let err = manager
            .authenticate("room", None, Some(""))
            .await
            .map(|_| ())
            .unwrap_err();
        assert_eq!(err.code, ErrorCode::Forbidden);
        assert_eq!(err.message, "请输入房间密码");

        let err = manager
            .authenticate("room", None, Some("wrong"))
            .await
            .map(|_| ())
            .unwrap_err();
        assert_eq!(err.code, ErrorCode::Forbidden);
        assert_eq!(err.message, "房间密码错误");

        let (_, session) = manager
            .authenticate("room", None, Some("secret"))
            .await
            .unwrap();
        assert_eq!(session.role, Role::Member);
        assert!(session.subject.starts_with("guest:"));

        let stored = Principal::guest_with_id(Some("guest123456".into()), None).unwrap();
        shared_policy.lock().unwrap().members.push(PolicyMember {
            subject: stored.subject.clone(),
            role: Role::Admin,
        });
        let (_, admin_session) = manager
            .authenticate("room", Some(stored), Some(""))
            .await
            .unwrap();
        assert_eq!(admin_session.role, Role::Admin);

        let member_principal = Principal {
            subject: "account:member".into(),
            name: "Member".into(),
            avatar: String::new(),
            kind: "account".into(),
            _issued_at: 0,
        };
        assert!(manager
            .authenticate("room", Some(member_principal.clone()), Some("wrong"))
            .await
            .is_ok());

        assert!(manager.authenticate("room", None, None).await.is_ok());

        {
            let mut p = shared_policy.lock().unwrap();
            p.password_hash = String::new();
            p.visibility = Visibility::Private;
        }
        let err = manager
            .authenticate("room", None, Some(""))
            .await
            .map(|_| ())
            .unwrap_err();
        assert_eq!(err.code, ErrorCode::NotFound);
        assert_eq!(err.message, "房间不存在或需要邀请");
        assert!(manager.authenticate("room", None, None).await.is_ok());
        assert!(manager
            .authenticate("room", Some(member_principal), Some(""))
            .await
            .is_ok());

        shared_policy.lock().unwrap().status = "closed".into();
        let err = manager
            .authenticate("room", None, None)
            .await
            .map(|_| ())
            .unwrap_err();
        assert_eq!(err.code, ErrorCode::NotFound);
        assert_eq!(err.message, "房间不存在");
    }
}
