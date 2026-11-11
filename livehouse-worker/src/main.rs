mod api;
mod auth;
mod model;
mod policy;
mod protocol;
mod queue;
mod room;
mod store;

use std::{sync::Arc, time::Duration};

use anyhow::Result;
use api::AppState;
use hyper_util::{
    rt::{TokioExecutor, TokioIo},
    server::conn::auto::Builder,
    service::TowerToHyperService,
};
use room::RoomManager;
use store::{RedisStore, StateStore};
use tracing_subscriber::EnvFilter;
use uuid::Uuid;

#[tokio::main]
async fn main() -> Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env().unwrap_or_else(|_| "livehouse_worker=info".into()),
        )
        .init();

    let redis_url =
        std::env::var("REDIS_URL").unwrap_or_else(|_| "redis://127.0.0.1:6379".to_owned());
    let prefix = std::env::var("LIVEHOUSE_REDIS_PREFIX").unwrap_or_else(|_| "livehouse".to_owned());
    let store = Arc::new(RedisStore::connect(&redis_url, prefix).await?);
    let store_trait: Arc<dyn StateStore> = store.clone();
    let node_id = std::env::var("LIVEHOUSE_NODE_ID").unwrap_or_else(|_| Uuid::new_v4().to_string());
    let max_members = std::env::var("LIVEHOUSE_MAX_MEMBERS")
        .ok()
        .and_then(|value| value.parse().ok())
        .filter(|value| *value > 0)
        .unwrap_or(100);
    let internal_token = std::env::var("INTERNAL_API_TOKEN")
        .ok()
        .map(|value| value.trim().to_owned())
        .filter(|value| !value.is_empty());
    let auth_mode =
        auth::AuthMode::from_env(&std::env::var("AUTH_MODE").unwrap_or_else(|_| "optional".into()));
    let allow_guests = auth_mode != auth::AuthMode::Required
        && std::env::var("ALLOW_GUESTS")
            .map(|value| value != "false")
            .unwrap_or(true);
    let authenticator = Arc::new(auth::Authenticator::new(
        std::env::var("AUTH_JWKS_URL")
            .unwrap_or_else(|_| "http://127.0.0.1:8083/api/user/.well-known/jwks.json".into()),
        std::env::var("AUTH_ISSUER").unwrap_or_else(|_| "urn:alisten:prod".into()),
        std::env::var("AUTH_AUDIENCE").unwrap_or_else(|_| "alisten-api".into()),
        auth_mode,
        std::env::var("AUTH_MAX_TOKEN_TTL_SECS")
            .ok()
            .and_then(|value| value.parse().ok())
            .unwrap_or(3600),
        Some(store.as_ref().clone()),
    ));
    let policies = Arc::new(policy::PolicyClient::new(
        std::env::var("POLICY_SERVICE_URL").unwrap_or_else(|_| "http://127.0.0.1:8081".into()),
        internal_token.clone(),
        std::env::var("POLICY_REFRESH_SECS")
            .ok()
            .and_then(|value| value.parse().ok())
            .unwrap_or(30),
        std::env::var("POLICY_MAX_STALE_SECS")
            .ok()
            .and_then(|value| value.parse().ok())
            .unwrap_or(300),
    ));
    let max_connections_per_subject = std::env::var("LIVEHOUSE_MAX_CONNECTIONS_PER_SUBJECT")
        .ok()
        .and_then(|value| value.parse().ok())
        .filter(|value| *value > 0)
        .unwrap_or(4);
    let private_idle_ttl_ms = std::env::var("PRIVATE_ROOM_IDLE_TTL_SECS")
        .ok()
        .and_then(|value| value.parse::<u64>().ok())
        .unwrap_or(604800)
        .saturating_mul(1000);
    let rooms = Arc::new(RoomManager::new(
        store_trait,
        policies,
        node_id.clone(),
        max_members,
        max_connections_per_subject,
        allow_guests,
        private_idle_ttl_ms,
    ));
    let allowed_origins = std::env::var("ALLOWED_ORIGINS")
        .unwrap_or_default()
        .split(',')
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned)
        .collect::<Vec<_>>();
    let state = AppState {
        rooms: rooms.clone(),
        auth: authenticator,
        internal_token: internal_token.map(Arc::from),
        node_id: Arc::from(node_id.clone()),
        store: store.clone(),
        http: reqwest::Client::new(),
        allowed_origins: Arc::new(allowed_origins),
        allow_no_origin: std::env::var("ALLOW_NO_ORIGIN")
            .map(|value| value == "true")
            .unwrap_or(false),
        limiter: Arc::new(api::EntryLimiter::default()),
    };

    let listen_address =
        std::env::var("LIVEHOUSE_ADDR").unwrap_or_else(|_| "127.0.0.1:8082".to_owned());
    let advertise_address =
        std::env::var("LIVEHOUSE_ADVERTISE_ADDR").unwrap_or_else(|_| listen_address.clone());
    store.heartbeat(&node_id, &advertise_address).await?;

    let heartbeat_store = store.clone();
    let heartbeat_node = node_id.clone();
    let heartbeat_address = advertise_address;
    let heartbeat = tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(5));
        loop {
            interval.tick().await;
            if let Err(error) = heartbeat_store
                .heartbeat(&heartbeat_node, &heartbeat_address)
                .await
            {
                tracing::error!(%error, "node heartbeat");
            }
        }
    });

    let lease_rooms = rooms.clone();
    let leases = tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_millis(3_000));
        loop {
            interval.tick().await;
            lease_rooms.renew_leases().await;
        }
    });
    let playback_rooms = rooms.clone();
    let playback = tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_millis(250));
        loop {
            interval.tick().await;
            playback_rooms.tick().await;
        }
    });

    let policy_rooms = rooms.clone();
    let policy_refresh = tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_secs(30));
        loop {
            interval.tick().await;
            policy_rooms.refresh_policies().await;
        }
    });

    let listener = tokio::net::TcpListener::bind(&listen_address).await?;
    tracing::info!(address = %listener.local_addr()?, %node_id, "livehouse-worker listening");
    let shutdown = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    tokio::pin!(shutdown);
    loop {
        tokio::select! {
            _ = &mut shutdown => break,
            accepted = listener.accept() => {
                let (stream, _) = accepted?;
                let state = state.clone();
                tokio::spawn(async move {
                    let service = TowerToHyperService::new(api::router(state));
                    let builder = Builder::new(TokioExecutor::new());
                    let connection = builder
                        .serve_connection_with_upgrades(TokioIo::new(stream), service);
                    if let Err(error) = connection.await {
                        tracing::debug!(%error, "HTTP connection closed");
                    }
                });
            }
        }
    }

    heartbeat.abort();
    leases.abort();
    playback.abort();
    policy_refresh.abort();
    rooms.shutdown().await;
    store.unregister_node(&node_id).await?;
    Ok(())
}
