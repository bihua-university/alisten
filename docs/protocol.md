# Livehouse WebSocket protocol v2

livehouse-worker 是房间运行时状态持有者。`livehouse-user` 仅提供账号、登录会话、JWT/JWKS；`livehouse-api` 提供房间元数据、成员、日更房间码、权限策略和音乐 HTTP API（房间数据存 PostgreSQL）。浏览器通过 gateway 的 `/ws` 建立 WebSocket。

## HTTP 路由

- `/api/user/*` → livehouse-user。
- `/api/house/*`、`/api/music/*` → livehouse-api。
- `/ws` → gateway 按 Redis 健康节点和房间归属转发到 worker。
- `/rpc`、`/internal/*` → gateway 直接返回 404。

账号注册、登录、刷新、退出、资料、改密、房间搜索/创建/详情、成员角色和日更房间码接口见根目录 `README.md`。worker 使用带内部 token 的 `GET /internal/rooms/{id}/policy` 从 livehouse-api 拉取策略。

## 连接与首帧认证

连接地址：`ws(s)://<gateway>/ws?roomId=<encoded-id>[&env=canary]`。URL 不携带 access token（携带 `password`/`housePwd` 查询参数会被忽略，不报错）；密码在首帧 JSON 中提交。

升级后 5 秒内必须发送不超过 16 KiB 的 `session.authenticate`，认证前发送业务请求会失败，且不会收到房间快照：

```json
{
  "version": 2,
  "kind": "request",
  "type": "session.authenticate",
  "requestId": "auth-1",
  "data": {
    "accessToken": "可选；已登录账号的 Bearer token",
    "displayName": "游客昵称，可选",
    "guestId": "游客稳定标识（8-64 位字母/数字/-/_），可选；不传则随机生成",
    "password": "房间密码（房间设置了密码且非成员时必填）",
    "clientTimeMs": 1730000000000
  }
}
```

worker 使用内存 + Redis 二级 JWKS 缓存（有效期 7 天）验证 Ed25519 `EdDSA` token（登录可选），并加载/刷新 `RoomPolicy`（含 `passwordHash`）。游客身份 subject 为 `guest:<guestId>`，昵称取 `displayName`（或服务端默认 `游客(xxxxxxxx)`），登录后也可直接传 `accessToken`。房间设置密码时：非 `room_members` 成员必须提供正确 `password`，否则返回 `FORBIDDEN`（`"请输入房间密码"` 或 `"房间密码错误"`）；`room_members` 成员（含通过房间码加入的游客）与房主/管理员免密。未设密码的公开房间所有人可进；未设密码的私有房间仅 `room_members` 成员可进（否则 `NOT_FOUND`）。WS 游客进入限制为 30 次/分钟/IP，认证失败限制为 20 次/分钟/IP。

成功后先返回认证响应，再发送 `room.snapshot`：

```json
{
  "version": 2,
  "kind": "response",
  "type": "session.authenticate",
  "requestId": "auth-1",
  "data": {
    "memberId": 123456789,
    "principal": { "kind": "account", "name": "小明", "avatar": "" },
    "role": "member",
    "roomSessionExpiresAt": 1730021600000,
    "serverTimeMs": 1730000000123
  }
}
```

公开房间会话为 6 小时，私有房间为 1 小时。token 刷新后可发送 `session.reauthenticate`，data 与首帧相同（含 `password`/`guestId`）；重新认证会再次检查策略与密码，且不能更换 subject。会话到期时发送 `session.revoked` 并关闭对应连接。房间删除发送 `room.closed`。

## 信封

只接受不超过 64 KiB 的 UTF-8 JSON 文本帧，协议版本固定为 `2`。请求与响应通过 `requestId` 关联，不同请求可以乱序完成；每条连接最多同时处理 16 个请求。写请求超时或断线后不会自动重放。

```json
{"version":2,"kind":"request","type":"clock.ping","requestId":"r1","data":{"clientTimeMs":123}}
```

成功响应：

```json
{"version":2,"kind":"response","type":"clock.ping","requestId":"r1","data":{"clientTimeMs":123,"serverTimeMs":456,"queueChecksum":"4b95f515"}}
```

失败响应保留关联信息，`data` 为 `{}`：

```json
{"version":2,"kind":"response","type":"queue.remove","requestId":"r2","data":{},"error":{"code":"NOT_FOUND","message":"未找到要删除的音乐"}}
```

无法关联请求的错误使用 `protocol.error`。错误码包括 `INVALID_MESSAGE`、`UNSUPPORTED_VERSION`、`UNKNOWN_TYPE`、`INVALID_ARGUMENT`、`NOT_FOUND`、`UNAUTHORIZED`、`UNAUTHENTICATED`、`FORBIDDEN`、`RATE_LIMITED`、`CONFLICT`、`PROVIDER_ERROR`、`UNAVAILABLE`、`LEASE_LOST` 和 `INTERNAL_ERROR`。

| 情况 | 错误码 | HTTP/WS |
| --- | --- | --- |
| token 无效、过期或未认证 | `UNAUTHENTICATED` | 401 |
| 私有房间不存在、游客或非成员 | `NOT_FOUND` | 404 |
| 公开房间关闭游客或角色权限不足 | `FORBIDDEN` | 403 |
| 策略不可用且无有效缓存 | `UNAVAILABLE` | 503 |
| 房间满、连接过多或入口频限 | `RATE_LIMITED` | 429/关闭 |

## WebSocket 房间操作

| type | 请求 data | 成功响应 data |
| --- | --- | --- |
| `session.authenticate` | `SessionAuthentication` | `AuthenticatedSession` |
| `session.reauthenticate` | `SessionAuthentication` | 更新后的会话信息 |
| `clock.ping` | `{ clientTimeMs }` | `{ clientTimeMs, serverTimeMs, queueChecksum }` |
| `room.sync` | `{}` | 完整 `RoomSnapshot` |
| `chat.send` | `{ content }` | `{}` |
| `member.update` | `{ name, clientTimeMs }` | `{ user, clientTimeMs, serverTimeMs }`；仅游客可调用 |
| `queue.remove` | `{ source, id }` | `{ source, id, name }` |
| `queue.like` | `{ source, id }` | `{ source, id, name, likes }` |
| `queue.get` | `{}` | `{ revision, queue: QueueData }` |
| `playback.skipVote` | `{}` | `{ currentVotes, requiredVotes, skipped }` |
| `playback.get` | `{}` | `PlaybackData` |
| `settings.get` | `{}` | `{ playMode }` |
| `settings.set` | `{ playMode? }` | 完整设置；仅 owner/admin 可修改 |
| `members.get` | `{}` | `{ users, onlineCount }` |

点歌使用 `POST /api/music/pick`（推荐 `POST /api/music/recommend`），WebSocket `queue.enqueue` 不对成员开放。点歌/推荐登录可选：账号通过可选 `Authorization` 识别，游客通过 `X-Guest-Id` 请求头（或 `guestId`）识别；游客昵称由 `userName` 或服务端 `guest_profiles` 存储。房间设置密码时必须携带正确的 `password`（`room_members` 成员免密），否则返回 HTTP 403 `"请输入房间密码"` 或 `"房间密码错误"`。歌曲从开始完整播放到结束，不提供暂停、恢复或 seek。聊天为 1–500 字符，昵称最长 80 字符，普通房间待播队列最多 10 首。

owner/admin 可修改队列设置和删除任意待播歌曲；所有进入房间的成员（含游客，role 至少为 `member`）都可删除 `pick_subject` 等于自身 subject 的自己点的歌。投票按 subject 去重，`system`/API key 不计入资格，阈值为 `ceil(eligible/3)` 且最少 1。

## 快照、版本与广播

```json
{
  "revision": 12,
  "room": { "id": "room-id", "name": "听歌房", "desc": "", "population": 1, "createTime": 123, "visibility": "private", "ultimate": false },
  "queue": { "items": [], "checksum": "4b95f515" },
  "playback": { "song": null, "user": null, "status": "stopped", "startedAtMs": 0, "positionMs": 0, "serverTimeMs": 456 },
  "members": { "users": [{ "name": "小明", "avatar": "", "kind": "account", "memberId": 123456789 }], "onlineCount": 1 },
  "settings": { "playMode": "sequential" },
  "chat": [],
  "serverTimeMs": 456
}
```

`RoomInfo` 使用 `visibility`，不再有 `needPwd`；房间 HTTP 接口额外返回 `hasPassword`（哈希经内部策略接口下发 worker，不对外返回）。`UserSnapshot` 使用 `name/avatar/kind/memberId`，不再下发 `emailHash`。在线人数按不同 principal 计算，展示成员按 subject 去重。

| event | data |
| --- | --- |
| `room.snapshot` | 完整 `RoomSnapshot` |
| `queue.changed` | `{ revision, operation, checksum }`；`operation` 为 `add/remove/like` 增量 |
| `playback.changed` | `{ revision, playback: PlaybackData }` |
| `members.changed` | `{ revision, members: MembersData }` |
| `settings.changed` | `{ revision, settings: SettingsData }` |
| `chat.created` | `{ revision, message: ChatData }` |
| `sync.required` | `{ reason }` |
| `session.revoked` | `{ memberId, reason, message }` |
| `room.closed` | `{ reason, message }` |
| `protocol.error` | `{ code, message }` |

`revision` 在每次状态变更后递增；各领域独立丢弃旧 revision，同一 revision 可同时包含队列与播放变化。收到 `sync.required` 后请求 `room.sync`。

队列只包含待播 `items`，当前歌曲由 `playback` 独立提供。队列按 `likes` 降序、`queuedAtMs` 升序、`source/id` 升序排序。checksum 使用排序后队列的 `source/id/likes/queuedAtMs` 计算 32 位 FNV-1a，以 8 位十六进制字符串传输。客户端校验不一致时通过 `queue.get` 单飞恢复。

`PlaybackData` 使用可推导锚点。`startedAtMs` 是服务器开始时间，`positionMs` 根据服务器时间推导并截断到时长。轻量 `clock.ping` 用于时钟校准，不周期广播完整播放状态。节点恢复时自动跳过已经结束的曲目。

## 内部 RPC

Go 服务使用 `POST /rpc`，带 `Authorization: Bearer <INTERNAL_API_TOKEN>`。worker 入口来自 Nacos `livehouse.json` 的 `api.workerUrl`，实际节点以 Redis 心跳和归属表为准，RPC 自动转发到归属节点。

响应为 `{ "version": 2, "data": ... }`。支持 `room.ensure`、`room.enter`、`room.list`、`room.policy.invalidate`、`room.delete` 及房间操作。`room.ensure` 仅用于配置/系统房间。

livehouse-api 把外部 `Authorization` 的 Bearer 内容放入 `X-Alisten-Credential` 透传给 worker；gateway 会剥掉外部客户端自带的该 header 和所有 `X-User-*`。worker 从账号 token 或公开游客身份生成 `UserSnapshot`，不信任客户端提交的角色或 subject。

`queue.enqueue` 只允许内部 RPC，提交展示与排序需要的歌曲元数据：

```json
{
  "type": "queue.enqueue",
  "roomId": "room-id",
  "data": {
    "song": { "id": "123", "source": "qq", "name": "歌曲", "artist": "歌手", "album": "专辑", "durationMs": 180000, "pictureUrl": "" },
    "user": { "name": "API" },
    "likes": 0
  }
}
```

## RoomPolicy 与故障降级

`GET /internal/rooms/{id}/policy` 返回：

```json
{
  "roomId": "01J...", "status": "active", "name": "深夜电台", "description": "",
  "visibility": "private", "allowGuests": false, "maxMembers": 100, "ultimate": false,
  "owner": "account:01J...", "admins": [],
  "members": [{ "subject": "account:01J...", "role": "member" }],
  "aclVersion": 7, "updatedAt": 1730000000000
}
```

私有房间返回所有 active 成员，公开房间只返回 owner/admin。worker 每 30 秒刷新本节点已加载房间；livehouse-api 变更后通过 `room.policy.invalidate` 立即重拉。拉取失败使用 last-known-good，超过 300 秒拒绝新进入，已有会话继续到会话到期。策略 404/status deleted 会关闭并清理运行时，不回退旧策略。

## 验证

```bash
cargo fmt --all -- --check
cargo test --workspace
cargo check --workspace --locked
go test ./...
cd frontend && npm run type-check && npm run lint && npm run build
```

线上信封与 DTO 由 `livehouse-worker/src/protocol.rs`、`livehouse-worker/src/model.rs` 和 `frontend/src/types/livehouse-protocol.ts` 定义。旧密码握手和 v1 协议已移除。
