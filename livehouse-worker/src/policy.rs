use std::{
    collections::HashMap,
    sync::Arc,
    time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tokio::sync::RwLock;

use crate::{
    model::{Role, Visibility},
    protocol::{ErrorCode, LivehouseError},
};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PolicyMember {
    pub subject: String,
    pub role: Role,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoomPolicy {
    pub room_id: String,
    pub status: String,
    pub name: String,
    pub description: String,
    pub visibility: Visibility,
    pub allow_guests: bool,
    #[serde(default)]
    pub password_hash: String,
    pub max_members: usize,
    #[serde(default)]
    pub ultimate: bool,
    pub owner: String,
    #[serde(default)]
    pub admins: Vec<String>,
    pub members: Vec<PolicyMember>,
    pub acl_version: u64,
    pub updated_at: u64,
}

impl RoomPolicy {
    pub fn role(&self, subject: &str) -> Role {
        self.members
            .iter()
            .find(|member| member.subject == subject)
            .map(|member| member.role)
            .unwrap_or(Role::Member)
    }

    pub fn is_explicit_member(&self, subject: &str) -> bool {
        subject == self.owner || self.members.iter().any(|member| member.subject == subject)
    }
}

pub fn hash_room_password(room_id: &str, password: &str) -> String {
    let digest = Sha256::digest(format!("{room_id}:{password}").as_bytes());
    digest
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect::<String>()
}

struct CachedPolicy {
    policy: RoomPolicy,
    fetched_at: Instant,
    refresh_at: Instant,
}

pub struct PolicyClient {
    base_url: String,
    token: Option<String>,
    http: reqwest::Client,
    cache: RwLock<HashMap<String, CachedPolicy>>,
    refresh_secs: u64,
    max_stale_secs: u64,
}

impl PolicyClient {
    pub fn new(
        base_url: String,
        token: Option<String>,
        refresh_secs: u64,
        max_stale_secs: u64,
    ) -> Self {
        Self {
            base_url: base_url.trim_end_matches('/').to_owned(),
            token,
            http: reqwest::Client::new(),
            cache: RwLock::new(HashMap::new()),
            refresh_secs,
            max_stale_secs,
        }
    }

    async fn fetch(&self, room_id: &str) -> Result<RoomPolicy, LivehouseError> {
        if room_id.is_empty() || room_id.len() > 128 {
            return Err(LivehouseError::invalid("房间 ID 无效"));
        }
        let mut request = self
            .http
            .get(format!("{}/internal/rooms/{room_id}/policy", self.base_url))
            .timeout(Duration::from_secs(1));
        if let Some(token) = &self.token {
            request = request.bearer_auth(token);
        }
        let response = request
            .send()
            .await
            .map_err(|_| LivehouseError::unavailable("房间策略服务暂不可用"))?;
        if response.status() == reqwest::StatusCode::NOT_FOUND {
            return Err(LivehouseError::not_found("房间不存在或需要邀请"));
        }
        if !response.status().is_success() {
            return Err(LivehouseError::unavailable("房间策略服务暂不可用"));
        }
        response
            .json::<RoomPolicy>()
            .await
            .map_err(|_| LivehouseError::unavailable("房间策略响应无效"))
    }

    fn cached(&self, cached: Option<&CachedPolicy>) -> Option<RoomPolicy> {
        cached
            .filter(|cached| {
                cached.fetched_at.elapsed() <= Duration::from_secs(self.max_stale_secs)
            })
            .map(|cached| cached.policy.clone())
    }

    pub async fn get(&self, room_id: &str) -> Result<RoomPolicy, LivehouseError> {
        let needs_refresh = {
            let cache = self.cache.read().await;
            match cache.get(room_id) {
                Some(cached) if cached.refresh_at > Instant::now() => {
                    return Ok(cached.policy.clone())
                }
                Some(cached) if self.cached(Some(cached)).is_some() => true,
                Some(_) => true,
                None => true,
            }
        };
        if needs_refresh {
            match self.fetch(room_id).await {
                Ok(policy) => {
                    self.cache.write().await.insert(
                        room_id.to_owned(),
                        CachedPolicy {
                            policy: policy.clone(),
                            fetched_at: Instant::now(),
                            refresh_at: Instant::now() + Duration::from_secs(self.refresh_secs),
                        },
                    );
                    return Ok(policy);
                }
                Err(error) => {
                    if error.code == ErrorCode::NotFound {
                        self.cache.write().await.remove(room_id);
                        return Err(error);
                    }
                    let cached = self.cached(self.cache.read().await.get(room_id));
                    if let Some(policy) = cached {
                        return Ok(policy);
                    }
                    return Err(error);
                }
            }
        }
        Err(LivehouseError::unavailable("房间策略不可用"))
    }

    pub async fn refresh(&self, room_id: &str) -> Result<RoomPolicy, LivehouseError> {
        match self.fetch(room_id).await {
            Ok(policy) => {
                self.cache.write().await.insert(
                    room_id.to_owned(),
                    CachedPolicy {
                        policy: policy.clone(),
                        fetched_at: Instant::now(),
                        refresh_at: Instant::now() + Duration::from_secs(self.refresh_secs),
                    },
                );
                Ok(policy)
            }
            Err(error) if error.code != ErrorCode::NotFound => {
                let cached = self.cached(self.cache.read().await.get(room_id));
                cached.ok_or(error)
            }
            Err(error) => Err(error),
        }
    }

    pub async fn invalidate(&self, room_id: &str) {
        self.cache.write().await.remove(room_id);
    }
}

pub type SharedPolicyClient = Arc<PolicyClient>;
