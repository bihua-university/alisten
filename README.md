## 壁画听歌房（Alisten）

一个音乐播放和房间管理系统，支持从网易云音乐、QQ音乐等平台获取音乐。房间支持公开游客访问，以及基于账号和限时邀请的私有访问。

## 仓库结构

| 路径 | 内容 |
| --- | --- |
| `gateway/` | Pingora 接入网关：Nacos 发现、HTTP 路由、基于 Redis 归属的 WebSocket 转发 |
| `livehouse-worker/` | Rust 房间节点：首帧认证、策略缓存、队列、成员、聊天、播放同步、Redis 运行时与租约 fencing |
| `cmd/livehouse-user` | Go 用户服务：账号、登录会话、用户资料、JWT 签名与 JWKS，使用 SQLite |
| `cmd/livehouse-api` | Go 房间与音乐 API：房间、成员、角色、日更房间码、权限策略、点歌、搜索、推荐与播放地址解析，使用 PostgreSQL |
| `cmd/musichub` | 音乐平台服务：曲库查询、播放链接、响度分析 |
| `crates/nacos-client/` | Rust 服务共用的轻量 Nacos client |
| `frontend/` | SolidJS 2 + TypeScript，Web 前端 |
| `internal/auth` | 共享鉴权包：Claims、Bearer、近期认证、远程 JWKS 与令牌验证，供 livehouse-user 和 livehouse-api 使用 |
| `internal/acl` | 独立角色权限库：可见性、角色解析和权限矩阵，不包含 HTTP、数据库或业务 API |
| `internal/httpx` | 共用 HTTP 组件：静态段优先的路由树、JSON 编解码、CORS、panic 恢复、客户端 IP 与 `x/time/rate` 限流，供 user 与 api 服务复用 |
| `internal/` | 其他 Go 共享包：worker RPC、Nacos 等 |
| `docs/` | 设计与协议说明 |

前端独立构建为静态站点，Go 服务不托管页面。

## Architecture

```text
浏览器 ── HTTP/WS ─▶ gateway :8080/:443
                       │
          /api/user/*  ├──────────────▶ livehouse-user :8083 ── 用户/会话/JWT/JWKS
          /api/house/* ├──────┐        livehouse-api :8081 ──── 房间/成员/权限/音乐
          /api/house/codes/*   ├──────────────▶   │
          /api/music/* ├──────┘                │ 拉取策略/失效
          /ws          │                       ▼
                       └────────────▶ livehouse-worker :8082 ◀── /rpc + 凭证
                                              │
                                              ▼
                                            Redis
```

`livehouse-user` 只负责用户、登录会话和令牌（SQLite），不处理房间。`livehouse-api` 是房间元数据、成员、日更房间码和权限策略的事实来源（PostgreSQL），通过用户服务的 JWKS 验证账号令牌，并通过 `POST /internal/users/lookup` 获取成员资料。worker 持有队列、播放、聊天与在线会话，只缓存房间策略。gateway 不判断房间权限，并直接拒绝外部 `/rpc` 与 `/internal/*`。

WebSocket URL 只包含 `roomId`（以及可选环境参数），不再包含密码或 access token。连接后第一帧必须是 `session.authenticate`；成功后才返回 `room.snapshot`。详见 [protocol v2](docs/protocol.md)。

## Config

`NACOS_SERVER_ADDR` 是 livehouse-user、livehouse-api、musichub 与 gateway 的引导配置（支持 `?namespace=canary` 与 URL 内嵌账号密码）。worker 的节点发现与房间归属只使用 Redis。

livehouse-user 与 livehouse-api 的其余设置都来自同一个 Nacos 文档 `livehouse.json`，启动时读取一次（修改后需重启）。除 `api.databaseUrl` 外每个字段都有内置默认值，文档未发布时服务仍会启动并使用默认值；文档格式错误会直接启动失败，避免线上静默使用默认值。livehouse-user 使用 SQLite，livehouse-api 使用 PostgreSQL。

### livehouse.json

| 字段 | 默认值 | 说明 |
| --- | --- | --- |
| `user.database` | `/data/alisten.db` | livehouse-user 的 SQLite 文件路径 |
| `api.databaseUrl` | 必填 | livehouse-api 的 PostgreSQL DSN |
| `corsOrigins` | `[]` | 跨源 allowlist；同源部署可留空 |
| `auth.issuer` | `urn:alisten:prod` | JWT issuer；canary 使用独立 issuer |
| `auth.audience` | `alisten-api` | JWT audience |
| `auth.accessTtlSeconds` | `3600` | access token 有效期 |
| `user.refreshCookieName` | `__Secure-alisten_refresh` | HttpOnly refresh cookie；canary 应使用不同名字 |
| `user.activeKid` | 密钥环首个 key | 当前签名 kid |
| `api.workerUrl` | `http://127.0.0.1:8082` | livehouse-api 的 worker `/rpc` 入口 |
| `api.publicBaseUrl` | 空 | 房间码邀请链接前缀；为空时返回相对链接，生产应设置 |
| `api.musichubNamespace` | 空 | 跨 namespace 发现 musichub；为空时使用 `NACOS_SERVER_ADDR` 的 namespace |
| `api.debug` | `false` | debug 日志与响应 |
| `api.rooms` | `[]` | 启动时播种的公开 `system:config` 持久房间 |

```json
{
  "user": { "database": "/data/alisten.db", "refreshCookieName": "__Secure-alisten_refresh", "activeKid": "2026-11" },
  "api": {
    "databaseUrl": "postgres://alisten:alisten@postgres:5432/alisten?sslmode=disable",
    "workerUrl": "http://livehouse-worker.alisten.svc.cluster.local:8082",
    "publicBaseUrl": "https://bihua-alisten-api.ggemo.com",
    "rooms": [{ "id": "<room-id>", "name": "BHU 听歌房", "desc": "BHU 听歌房" }]
  },
  "corsOrigins": ["https://bihua-alisten-api.ggemo.com"],
  "auth": { "issuer": "urn:alisten:prod", "audience": "alisten-api", "accessTtlSeconds": 3600 }
}
```

`api.rooms` 只使用 `id`、`name`、`desc`，播种的房间固定为公开并允许游客；房间密码在创建房间或房间设置中按房间单独配置。旧 `ROOMS_CONFIG` / `LIVEHOUSE_API_CONFIG` 文档中的 `persist` 数组对应 `api.rooms`。

### 环境变量

livehouse-user 额外读取两个环境变量：

| 变量 | 说明 |
| --- | --- |
| `AUTH_KEYRING_FILE` | 必填，Ed25519 密钥环 JSON 的挂载路径 |
| `INTERNAL_API_TOKEN` | 必填，校验 livehouse-api 的成员资料查询 |

livehouse-api 只额外读取一个环境变量：

| 变量 | 说明 |
| --- | --- |
| `INTERNAL_API_TOKEN` | 必填，与 worker、user 共用的内部 Bearer Token |

两个服务的监听端口固定为 livehouse-user `8083`、livehouse-api `8081`，启动后注册到 Nacos。livehouse-api 通过 Nacos 发现 `livehouse-user`，JWKS 与成员资料都从用户服务读取，不再需要 `USER_SERVICE_URL`；JWKS 缓存有效期 7 天，未知 kid 会提前触发刷新以支持密钥轮换。其余服务仍使用以下环境变量：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | musichub `9090`、gateway `8080` | gateway 与 musichub 的监听端口 |
| `MUSICHUB_CONFIG` | 必填 | musichub 的 Nacos 配置 Data ID（如 `musichub.json`） |
| `LIVEHOUSE_ADDR` | `127.0.0.1:8082` | worker 监听地址 |
| `POLICY_SERVICE_URL` | `http://127.0.0.1:8081` | worker 获取房间权限策略的地址 |
| `USER_SERVICE_NAME` | `livehouse-user` | gateway 的用户 Nacos 服务名 |
| `LIVEHOUSE_API_NAME` | `livehouse-api` | gateway 的房间与音乐 Nacos 服务名 |
| `REDIS_URL` | `redis://127.0.0.1:6379` | gateway 与 worker 共用的 Redis |
| `LIVEHOUSE_REDIS_PREFIX` | `livehouse` | Redis key 前缀，环境间需隔离 |
| `INTERNAL_API_TOKEN` | 空 | 内部 `/rpc`、策略与用户资料接口 Bearer Token，生产必须设置 |
| `CANARY_NACOS_NAMESPACE` | 空 | Canary namespace；需同时隔离 DB、Redis 前缀和密钥 |

从旧配置迁移：`PORT` 改为固定端口；`AUTH_ISSUER`、`AUTH_AUDIENCE`、`AUTH_ACCESS_TTL_SECS` → `auth.*`；`AUTH_ACTIVE_KID` → `user.activeKid`；`REFRESH_COOKIE_NAME` → `user.refreshCookieName`；`USER_DB_PATH`、`IDENTITY_DB_PATH` → `user.database`；`HOUSE_DB_PATH` → `api.databaseUrl`（改为 PostgreSQL DSN）；`CORS_ORIGINS` → `corsOrigins`；`ROOMS_CONFIG` → `api.rooms`；`PUBLIC_BASE_URL` → `api.publicBaseUrl`；`LIVEHOUSE_API`、`LIVEHOUSE_RPC_URL` → `api.workerUrl`；`USER_SERVICE_URL` 与 `MUSICHUB_NACOS_NAMESPACE` 不再需要；`DEBUG` → `api.debug`；`AUTH_KEYRING_FILE`、`INTERNAL_API_TOKEN` 保持环境变量（user 也需要）。

worker 使用 `AUTH_ISSUER`、`AUTH_AUDIENCE`、`AUTH_JWKS_URL` 验证用户令牌（前两者需与 `livehouse.json` 的 `auth` 保持一致），JWKS 使用内存 + Redis 二级缓存，有效期 7 天；使用 `POLICY_SERVICE_URL` 和 `INTERNAL_API_TOKEN` 获取房间策略。`POLICY_REFRESH_SECS=30`、`POLICY_MAX_STALE_SECS=300`、`ALLOW_GUESTS=true` 为默认值；`auth.accessTtlSeconds` 不应大于 worker 的 `AUTH_MAX_TOKEN_TTL_SECS`（默认 3600）。生产 Web 应配置 `ALLOWED_ORIGINS`；无 Origin 的受信原生客户端可显式设置 `ALLOW_NO_ORIGIN=true`。

密钥环格式如下。私钥只能放在受控 secret 中，公钥通过 `/api/user/.well-known/jwks.json` 发布；数据库故障不影响 JWKS 读取。

```json
{
  "keys": [
    { "kid": "2026-11", "privateKey": "<base64url-encoded-32-byte-seed>" }
  ]
}
```

## API 接口

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| `POST` | `/api/user/register`、`/api/user/login` | 注册/登录并设置 refresh cookie |
| `POST` | `/api/user/refresh`、`/api/user/logout` | 轮换/注销 refresh session |
| `GET` / `PATCH` | `/api/user/me` | 账号资料 |
| `POST` | `/api/user/password` | 修改密码并撤销登录会话 |
| `GET` | `/api/user/.well-known/jwks.json` | Ed25519 JWKS |
| `POST` | `/api/house/add` | 创建公开/私有房间；登录可选，支持 `X-Guest-Id` 游客身份与可选 `password` |
| `POST` | `/api/house/guest-profile` | 保存游客昵称与头像（`X-Guest-Id` 请求头），无需登录 |
| `GET` / `POST` | `/api/house/search` | 搜索公开房间及当前身份（账号或游客）所属私有房间 |
| `GET` / `PATCH` / `DELETE` | `/api/house/{id}` | 房间详情、设置（含 `password` 设置/清除）与删除；登录可选，按房主/管理员角色鉴权 |
| `GET` / `PATCH` / `DELETE` | `/api/house/{id}/members[/{subject}]` | 成员与角色管理（角色修改限房主） |
| `POST` | `/api/house/{id}/transfer`、`/leave` | 转让或离开（登录可选，支持游客 subject） |
| `GET` | `/api/house/{id}/code` | 房主/管理员读取当天房间码与邀请链接（支持游客房主/管理员） |
| `GET` | `/api/house/codes/{code}` | 房间码预览（公开） |
| `POST` | `/api/house/codes/{code}/accept` | 使用房间码加入（支持游客身份） |
| `POST` | `/api/music/pick`、`/recommend` | 点歌和推荐；登录可选（Bearer 或 `X-Guest-Id`），房间设密码时需校验 `password`（已存成员免密） |
| `POST` | `/api/music/search`、`/searchsonglist`、`/resolve` | 音乐搜索和播放地址解析（公开） |
| `POST` | `/internal/users/lookup` | livehouse-api 批量读取成员资料，需 `INTERNAL_API_TOKEN` |

登录在所有房间与点歌功能中均为可选：请求携带 `Authorization: Bearer` 时使用账号身份（subject `account:<id>`），否则使用 `X-Guest-Id` 请求头（8–64 位字母/数字/`-`/`_`）对应 `guest:<guestId>` subject；游客昵称与头像持久化在 PostgreSQL `guest_profiles` 表。创建房间请求：`{ "name": "深夜电台", "desc": "", "visibility": "private", "password": "可选房间密码" }`。房间密码以 `hex(SHA-256(roomId + ":" + password))` 形式存于 `rooms.password_hash`（接口只返回 `hasPassword`），WS 进房与 HTTP 点歌/推荐均校验密码，房主/管理员/已存成员免密。私有且未设密码的房间仍只允许成员进入；私有房间也可使用 6 位日更房间码加入（HMAC-SHA256 派生、按 UTC 日轮换、接受后写入 `room_members` 成为成员并免密）。点歌入队使用验证后的账号资料或游客资料（昵称取请求 `userName` 或服务端 `guest_profiles`）。

## Build and run

```bash
go build -o livehouse-user ./cmd/livehouse-user
go build -o livehouse-api ./cmd/livehouse-api
go build -o musichub ./cmd/musichub
cargo build --release --locked -p gateway -p livehouse-worker
```

启动前准备 Nacos（livehouse 相关服务需发布 `livehouse.json`，其中 `api.databaseUrl` 必填）、PostgreSQL、Redis、身份密钥环和必要环境变量，然后分别启动 musichub、livehouse-user、livehouse-worker、livehouse-api 与 gateway。Windows 下二进制带 `.exe`。`build.sh` 构建所有服务。

旧 Redis 运行时中的 `password`、`emailHash` 和旧投票 key 会在加载/重写时忽略或清除（房间密码哈希只存 PostgreSQL，不写 Redis 房间状态）。worker 的 JWKS 使用内存 + Redis 二级缓存，有效期 7 天；WS 游客进入限制为 30 次/分钟/IP，认证失败限制为 20 次/分钟/IP。

## 前端

```bash
cd frontend
npm ci
npm run type-check
npm run lint
npm run build
```

access token 只保存在内存，refresh token 通过 `Alisten-Refresh-Token` 响应头下发并保存在本地存储，刷新时以同名请求头携带（同站部署仍兼容 HttpOnly cookie）；401 最多刷新并重试一次。私有房间码通过 `/invite/<code>` 打开，页面使用 `Referrer-Policy: no-referrer`，接受后通过 History API 清除 URL 中的 code 并直接进入，不刷新页面。prod/canary 切换会清理账号 token 和房间状态。

开发使用 `cd frontend && npm run dev`。Web 构建（Vite）通过 `VITE_WS_URL`、`VITE_API_URL`、`VITE_APP_NAME` 注入公开配置，默认值在 `frontend/src/utils/config.ts`。部署说明见 [frontend/README.md](frontend/README.md)，前端规范见 [frontend/AGENTS.md](frontend/AGENTS.md)。

## 验证

```bash
cargo fmt --all -- --check
cargo test --workspace
cargo check --workspace --locked
go test ./...
cd frontend && npm run type-check && npm run lint && npm run build
```

livehouse-api 的 store 与 HTTP 测试需要 PostgreSQL：设置 `TEST_DATABASE_URL='postgres://user:pass@127.0.0.1:5432/db?sslmode=disable'` 后运行 `go test ./cmd/livehouse-api/...`，未设置时这些用例会跳过。
