use std::{
    collections::HashMap,
    sync::Arc,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use ed25519_dalek::{Signature, VerifyingKey};
use serde::{Deserialize, Serialize};
use tokio::sync::RwLock;

use crate::protocol::{ErrorCode, LivehouseError};

/// Fetched signing keys are trusted for seven days. Key rotation still works
/// because an unknown key ID triggers an early refresh.
const JWKS_TTL_SECS: u64 = 7 * 24 * 60 * 60;
/// How long a stale JWKS may still be used while the user service is down.
const JWKS_STALE_SECS: u64 = 7 * 24 * 60 * 60;
/// Unknown key IDs bypass the cache at most once per this interval.
const JWKS_UNKNOWN_KID_RETRY_SECS: u64 = 30;

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum AuthMode {
    Off,
    Optional,
    Required,
}

impl AuthMode {
    pub fn from_env(value: &str) -> Self {
        match value {
            "off" => Self::Off,
            "required" => Self::Required,
            _ => Self::Optional,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Principal {
    pub subject: String,
    pub name: String,
    pub avatar: String,
    pub kind: String,
    #[serde(skip)]
    pub _issued_at: u64,
}

impl Principal {
    pub fn guest(name: Option<String>) -> Result<Self, LivehouseError> {
        let name = name.unwrap_or_default().trim().to_owned();
        if name.chars().count() > 80 {
            return Err(LivehouseError::invalid("游客昵称最长 80 个字符"));
        }
        Ok(Self {
            subject: format!("guest:{}", uuid::Uuid::new_v4()),
            name: if name.is_empty() {
                format!("游客({})", &uuid::Uuid::new_v4().simple().to_string()[..8])
            } else {
                name
            },
            avatar: String::new(),
            kind: "guest".to_owned(),
            _issued_at: 0,
        })
    }

    pub fn guest_with_id(
        guest_id: Option<String>,
        name: Option<String>,
    ) -> Result<Self, LivehouseError> {
        let Some(guest_id) = guest_id.filter(|id| {
            (8..=64).contains(&id.len())
                && id
                    .chars()
                    .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
        }) else {
            return Self::guest(name);
        };
        let name = name.unwrap_or_default().trim().to_owned();
        if name.chars().count() > 80 {
            return Err(LivehouseError::invalid("游客昵称最长 80 个字符"));
        }
        let suffix = &guest_id[guest_id.len() - 8..];
        Ok(Self {
            subject: format!("guest:{guest_id}"),
            name: if name.is_empty() {
                format!("游客({suffix})")
            } else {
                name
            },
            avatar: String::new(),
            kind: "guest".to_owned(),
            _issued_at: 0,
        })
    }
}

#[derive(Debug, Deserialize)]
struct TokenHeader {
    alg: String,
    typ: String,
    kid: String,
}

#[derive(Debug, Deserialize)]
#[serde(untagged)]
enum Audience {
    One(String),
    Many(Vec<String>),
}

impl Audience {
    fn contains(&self, expected: &str) -> bool {
        match self {
            Self::One(value) => value == expected,
            Self::Many(values) => values.iter().any(|value| value == expected),
        }
    }
}

#[derive(Debug, Deserialize)]
struct Claims {
    iss: String,
    aud: Audience,
    sub: String,
    sid: String,
    exp: u64,
    iat: u64,
    #[serde(default)]
    name: String,
    #[serde(default)]
    avatar: String,
    #[serde(rename = "typ")]
    token_type: String,
}

#[derive(Clone, Debug, Deserialize)]
struct Jwk {
    kty: String,
    crv: String,
    alg: String,
    kid: String,
    x: String,
    #[serde(default)]
    d: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
struct Jwks {
    keys: Vec<Jwk>,
}

struct CachedJwks {
    value: Jwks,
    fetched_at: Instant,
    unknown_kids: HashMap<String, Instant>,
}

pub struct Authenticator {
    url: String,
    issuer: String,
    audience: String,
    mode: AuthMode,
    max_ttl_secs: u64,
    http: reqwest::Client,
    store: Option<crate::store::RedisStore>,
    cache: RwLock<Option<CachedJwks>>,
}

impl Authenticator {
    pub fn new(
        url: String,
        issuer: String,
        audience: String,
        mode: AuthMode,
        max_ttl_secs: u64,
        store: Option<crate::store::RedisStore>,
    ) -> Self {
        Self {
            url,
            issuer,
            audience,
            mode,
            max_ttl_secs,
            http: reqwest::Client::new(),
            store,
            cache: RwLock::new(None),
        }
    }
    async fn fetch(&self) -> Result<Jwks, LivehouseError> {
        let response = self
            .http
            .get(&self.url)
            .timeout(Duration::from_secs(2))
            .send()
            .await
            .map_err(|_| LivehouseError::unavailable("账号认证服务暂不可用"))?;
        if !response.status().is_success() {
            return Err(LivehouseError::unavailable("账号认证服务暂不可用"));
        }
        let raw = response
            .text()
            .await
            .map_err(|_| LivehouseError::unavailable("账号认证服务响应无效"))?;
        let jwks = serde_json::from_str::<Jwks>(&raw)
            .map_err(|_| LivehouseError::unavailable("账号认证服务响应无效"))?;
        if let Some(store) = &self.store {
            if let Err(error) = store.cache_jwks(&raw).await {
                tracing::warn!(%error, "cache JWKS in Redis");
            }
        }
        Ok(jwks)
    }

    async fn load_l2_cache(&self) {
        if self.cache.read().await.is_some() {
            return;
        }
        let Some(store) = &self.store else {
            return;
        };
        let Ok(Some(raw)) = store.cached_jwks().await else {
            return;
        };
        let Ok(value) = serde_json::from_str::<Jwks>(&raw) else {
            return;
        };
        let mut cache = self.cache.write().await;
        if cache.is_none() {
            *cache = Some(CachedJwks {
                value,
                fetched_at: Instant::now(),
                unknown_kids: HashMap::new(),
            });
        }
    }

    async fn jwks(&self, kid: &str) -> Result<Jwks, LivehouseError> {
        self.load_l2_cache().await;
        let refresh = {
            let cache = self.cache.read().await;
            match cache.as_ref() {
                None => true,
                Some(cache) if cache.fetched_at.elapsed() >= Duration::from_secs(JWKS_TTL_SECS) => {
                    true
                }
                Some(cache) => {
                    !cache.value.keys.iter().any(|key| key.kid == kid)
                        && cache.unknown_kids.get(kid).is_none_or(|at| {
                            at.elapsed() >= Duration::from_secs(JWKS_UNKNOWN_KID_RETRY_SECS)
                        })
                }
            }
        };
        if refresh {
            let fetched = match self.fetch().await {
                Ok(fetched) => fetched,
                Err(error) => {
                    let cached = self.cache.read().await.as_ref().and_then(|cached| {
                        (cached.fetched_at.elapsed() <= Duration::from_secs(JWKS_STALE_SECS))
                            .then(|| cached.value.clone())
                    });
                    return cached.ok_or(error);
                }
            };
            let mut cache = self.cache.write().await;
            let mut unknown_kids = cache
                .take()
                .map(|cache| cache.unknown_kids)
                .unwrap_or_default();
            if !fetched.keys.iter().any(|key| key.kid == kid) {
                unknown_kids.insert(kid.to_owned(), Instant::now());
            } else {
                unknown_kids.remove(kid);
            }
            *cache = Some(CachedJwks {
                value: fetched,
                fetched_at: Instant::now(),
                unknown_kids,
            });
        } else {
            let mut cache = self.cache.write().await;
            if let Some(cache) = cache.as_mut() {
                if !cache.value.keys.iter().any(|key| key.kid == kid) {
                    cache.unknown_kids.insert(kid.to_owned(), Instant::now());
                }
            }
        }
        let cache = self.cache.read().await;
        cache
            .as_ref()
            .map(|cache| cache.value.clone())
            .ok_or_else(|| LivehouseError::unavailable("账号认证服务暂不可用"))
    }

    fn invalid_token() -> LivehouseError {
        LivehouseError::new(ErrorCode::Unauthenticated, "账号凭证无效或已过期")
    }

    pub async fn authenticate(&self, token: &str) -> Result<Principal, LivehouseError> {
        if self.mode == AuthMode::Off || token.is_empty() {
            return Err(Self::invalid_token());
        }
        let mut parts = token.split('.');
        let (Some(encoded_header), Some(encoded_claims), Some(encoded_signature), None) =
            (parts.next(), parts.next(), parts.next(), parts.next())
        else {
            return Err(Self::invalid_token());
        };
        let header: TokenHeader = serde_json::from_slice(
            &URL_SAFE_NO_PAD
                .decode(encoded_header)
                .map_err(|_| Self::invalid_token())?,
        )
        .map_err(|_| Self::invalid_token())?;
        if header.alg != "EdDSA" || header.typ != "at+jwt" {
            return Err(Self::invalid_token());
        }
        let jwks = self.jwks(&header.kid).await?;
        let jwk = jwks
            .keys
            .iter()
            .find(|key| key.kid == header.kid)
            .ok_or_else(Self::invalid_token)?;
        if jwk.kty != "OKP" || jwk.crv != "Ed25519" || jwk.alg != "EdDSA" || jwk.d.is_some() {
            return Err(Self::invalid_token());
        }
        let public: [u8; 32] = URL_SAFE_NO_PAD
            .decode(&jwk.x)
            .map_err(|_| Self::invalid_token())?
            .try_into()
            .map_err(|_| Self::invalid_token())?;
        let verifying_key = VerifyingKey::from_bytes(&public).map_err(|_| Self::invalid_token())?;
        let signature = Signature::from_slice(
            &URL_SAFE_NO_PAD
                .decode(encoded_signature)
                .map_err(|_| Self::invalid_token())?,
        )
        .map_err(|_| Self::invalid_token())?;
        let signing_input = format!("{encoded_header}.{encoded_claims}");
        verifying_key
            .verify_strict(signing_input.as_bytes(), &signature)
            .map_err(|_| Self::invalid_token())?;
        let claims: Claims = serde_json::from_slice(
            &URL_SAFE_NO_PAD
                .decode(encoded_claims)
                .map_err(|_| Self::invalid_token())?,
        )
        .map_err(|_| Self::invalid_token())?;
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_secs();
        if claims.iss != self.issuer
            || !claims.aud.contains(&self.audience)
            || claims.token_type != "at+jwt"
            || !claims.sub.starts_with("account:")
            || claims.sid.is_empty()
            || claims.exp <= claims.iat
            || claims.exp - claims.iat > self.max_ttl_secs + 60
            || now > claims.exp.saturating_add(30)
            || claims.iat > now.saturating_add(30)
        {
            return Err(Self::invalid_token());
        }
        Ok(Principal {
            subject: claims.sub,
            name: if claims.name.trim().is_empty() {
                "账号用户".to_owned()
            } else {
                claims.name
            },
            avatar: claims.avatar,
            kind: "account".to_owned(),
            _issued_at: claims.iat,
        })
    }
}

pub type SharedAuthenticator = Arc<Authenticator>;

#[cfg(test)]
mod tests {
    use std::io::{Read, Write};

    use ed25519_dalek::{Signer, SigningKey};

    use super::*;

    #[test]
    fn guest_with_valid_id_gets_stable_subject_and_default_name() {
        let principal = Principal::guest_with_id(Some("abcd1234efgh".into()), None).unwrap();
        assert_eq!(principal.subject, "guest:abcd1234efgh");
        assert_eq!(principal.name, "游客(1234efgh)");
        assert_eq!(principal.kind, "guest");
        assert!(principal.avatar.is_empty());

        let named =
            Principal::guest_with_id(Some("abcd-1234_efgh".into()), Some("  昵称  ".into()))
                .unwrap();
        assert_eq!(named.subject, "guest:abcd-1234_efgh");
        assert_eq!(named.name, "昵称");
    }

    #[test]
    fn guest_with_invalid_id_falls_back_to_random_guest() {
        for id in [
            "",
            "short",
            "has space",
            "has!char",
            "中文中文中文中文中文中文中文中文",
        ] {
            let principal = Principal::guest_with_id(Some(id.to_owned()), None).unwrap();
            assert_ne!(principal.subject, format!("guest:{id}"));
            assert!(principal.subject.starts_with("guest:"));
        }
        let too_long = "a".repeat(65);
        let principal = Principal::guest_with_id(Some(too_long), None).unwrap();
        assert_ne!(principal.subject.len(), 70);
        assert!(
            Principal::guest_with_id(Some("validguest1".into()), Some("x".repeat(81))).is_err()
        );
    }

    #[tokio::test]
    async fn verifies_eddsa_jwt_against_jwks() {
        let signing = SigningKey::from_bytes(&[7; 32]);
        let public = URL_SAFE_NO_PAD.encode(signing.verifying_key().as_bytes());
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let server = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut buffer = [0; 2048];
            let _ = stream.read(&mut buffer);
            let body = format!(
                r#"{{"keys":[{{"kty":"OKP","crv":"Ed25519","alg":"EdDSA","kid":"test","x":"{public}"}}]}}"#
            );
            write!(stream, "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}", body.len(), body).unwrap();
        });
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_secs();
        let header = URL_SAFE_NO_PAD.encode(r#"{"alg":"EdDSA","typ":"at+jwt","kid":"test"}"#);
        let claims = URL_SAFE_NO_PAD.encode(format!(r#"{{"iss":"urn:alisten:test","aud":"alisten-api","sub":"account:user","sid":"session","iat":{},"exp":{},"typ":"at+jwt","name":"User","avatar":""}}"#, now, now + 3600));
        let input = format!("{header}.{claims}");
        let signature = URL_SAFE_NO_PAD.encode(signing.sign(input.as_bytes()).to_bytes());
        let token = format!("{input}.{signature}");
        let auth = Authenticator::new(
            format!("http://{address}/jwks.json"),
            "urn:alisten:test".into(),
            "alisten-api".into(),
            AuthMode::Optional,
            3600,
            None,
        );
        let principal = auth.authenticate(&token).await.unwrap();
        assert_eq!(principal.subject, "account:user");
        assert_eq!(principal.name, "User");
        server.join().unwrap();
    }
}
