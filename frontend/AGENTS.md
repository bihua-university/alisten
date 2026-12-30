# AGENTS.md

本文件用于指导「人类贡献者」与「AI 编程代理」在本前端目录内协作时的默认行为、工程约束与常用入口。

---

## 项目定位

**壁画听歌房**（Alisten）是实时在线听歌房 **Web** 应用（仅 Web 平台）。多人在同一房间同步播放、点歌、聊天，支持歌词同步和浏览器媒体会话。

---

## 技术基线

- **前端框架**：SolidJS **2.0.6**（`solid-js` 负责响应式与流程控制，`@solidjs/web` 负责 DOM 渲染、`render`、`Portal`、`Errored` 等）
- **开发语言**：TypeScript 5.9，`strict: true`
- **构建工具**：Vite 8 + `@solidjs/vite-plugin`（标准 JSX 编译、HMR、`.env` 环境变量）
- **样式**：`src/styles.css` 全局样式与工具类 + `src/styles.ts` 的 `css(...)` 合并生成 CSS 字符串；语义颜色、字号和动效参数在 `src/theme.ts`
- **图标**：`src/assets/icons/` 中的 SVG 通过 `?raw` 内联，由 `components/icon.tsx` 的 `Icon` 渲染
- **状态管理**：模块级 `EventTarget` Store，组件通过 `useStore(store, selector)` 桥接为 Solid Accessor
- **工具库**：`crypto-js`、`music-metadata`
- **Node.js 版本**：22.x（>= 22.12，见 `.node-version`）

---

## 项目结构

```
frontend/
├── index.html                 # HTML 入口（#root，加载 /src/main.tsx）
├── vite.config.ts             # Vite 配置、solid() 插件、@ -> src 别名
├── public/                    # icon.png、manifest.webmanifest、_headers、sw.js
└── src/
    ├── main.tsx               # 初始化 runtime/storage/lifecycle、外观与账号后 render(<App />)
    ├── app.tsx                # 主界面、导航、房间切换与桌面右侧栏
    ├── theme.ts               # 语义颜色、font()、compact()、windowSize()、motionDuration()
    ├── styles.ts              # css() 样式合并工具（StyleInput 类型）
    ├── styles.css             # 全局 reset、表单样式、工具类与动画
    ├── hooks/use-store.ts     # useStore：EventTarget Store -> Solid Accessor
    ├── stores/                # Store 类、播放时钟与 livehouse v2 协议
    ├── components/            # ui.tsx 基础组件，以及歌词、搜索、队列、聊天、房间、设置等
    ├── types/                 # UI 类型与 livehouse-protocol.ts v2 协议类型
    └── utils/                 # config、api、api-client、storage、runtime、lifecycle 等
```

---

## 开发 / 构建 / 检查命令

```bash
npm install

# 开发热更新（http://127.0.0.1:8790）
npm run dev

# 类型检查与代码检查
npm run type-check
npm run lint
npm run lint:fix

# 生产构建与预览（输出 dist/）
npm run build
npm run preview
```

**质量门槛**：只要改动涉及逻辑/类型/样式，至少跑通 `npm run type-check`、`npm run lint` 和 `npm run build`。

### 测试约定

- 不编写或新增 UI、前端单元测试，不通过浏览器自动化变相添加尺寸/坐标/断点断言。
- UI 与布局改动通过实际浏览器检查，代码质量用类型检查、Lint 和构建验证。

---

## UI / 样式规范

视觉规范以 `DESIGN.md` 为准。不显示左侧栏，导航收进顶部菜单；顶部参考 Spotify 搜索栏，内容和右侧采用独立面板。听歌房主界面仅显示歌词，当前行放大并高亮，切换带 CSS 过渡；默认关闭右侧面板。右侧面板桌面宽度 480px，紧凑桌面（<=1100px）420px。底部播放器左侧封面，主体歌曲信息和宽进度条，时间靠右；右侧保留切歌、音量和辅助入口。主内容和右侧面板无外边框；顶部栏和底部播放器贴边，背景固定 `#000000`。

### Solid 2 编码规则（重要，和 Solid 1 / NSH 不同）

- **响应式 API 来自 `'solid-js'`**：`createSignal`、`createMemo`、`createEffect(compute, effectFn)`、`createTrackedEffect`、`onCleanup`、`untrack`。没有 `signal`、`.set`、`.update`、`batch`、`onMount`。
  - Signal 使用 `const [x, setX] = createSignal(initial)`；`setX(v)` 或 `setX(prev => ...)`。
  - 组件 body 只执行一次，挂载时监听 / 定时器直接写在 body 并用 `onCleanup` 清理；`onCleanup` 只在同步的 owner 作用域调用（不要放进 `setTimeout`/`queueMicrotask` 回调）。
  - 需要追踪信号的单阶段副作用用 `createTrackedEffect(() => { ...; return cleanup })`（在回调内通过 `return () => ...` 返回清理函数，不要在里面调 `onCleanup`）。
  - 两阶段 `createEffect(compute, effectFn)`：`compute` 中读取信号，返回值传给 `effectFn`；`effectFn` 内读取信号不触发追踪。
- **控制流与 DOM 组件**：`Show`、`For`、`Switch`、`Match` 从 `'solid-js'` 导入，`Portal`、`render`、`Errored` 可从 `'@solidjs/web'`（或 `Errored` 从 `'solid-js'`）导入。使用原生小写 HTML 标签（`<div>`、`<span>`、`<button>`、`<input>` 等），不使用 `View`/`Text`/`nsh`。
  - `<For each={items()}>{(item, index) => ...}</For>`：`item` 是原始值（直接 `item.xxx`），`index` 是 Accessor（`index()`）。`For` 不支持 `key` 属性。
  - `<Show when={...} fallback={...}>`：直接写子节点；回调子节点参数是 Accessor。
  - `props` 不要解构，在 JSX 或响应式函数里用 `props.foo` 保持响应性。
- **JSX 属性**：`class`（不是 `className`），小写 HTML 属性名（`maxlength`、`autocomplete`、`autofocus`、`tabindex`），`aria-*` 布尔枚举用字符串 `'true' | 'false'`（如 `aria-pressed`、`aria-selected`）。事件用 `onClick`、`onInput`、`onKeyDown` 等。ref 用回调形式 `ref={(el) => { refVar = el }}`。
- **style 属性**：必须传 `css(...)` 生成的 CSS 字符串（`style={css(font(), { color: foreground }, props.style)}`），不要直接给 `style` 传普通 camelCase 对象或数组（Solid 2 内部用 `style.setProperty`，需要 kebab-case 与带单位字符串，`css()` 已处理转换和 NSH 风格键名）。
- **共享 UI 组件**（`components/ui.tsx`）：`IconButton`、`AsyncIconButton`、`TextButton`、`Artwork`、`EmptyState`、`Skeleton`、`Modal`、`Popover`、`Input`（`onChange({ value })`、Enter 触发 `onSubmit`）、`Switch`、`Slider`（`onChange({ value })`）、`Button`、`Link`。优先复用，不要重复实现 Modal/Popover 的 Escape 与点击外部关闭。

### 状态管理（Store 模式）

- 所有全局状态通过 `src/stores/` 中的 Store 类管理，继承 `EventTarget` 的 `Store`（`setState` 派发 `change` 事件）。
- 组件通过 `useStore(store, selector)` 取得 Accessor（返回函数调用读取）。组件卸载时 `useStore` 自动清理监听。
- 音频层通过 `playerStore.setAudioPlayer({ seek, play })` 注册原生 `<audio>` 桥接，由 `audio-engine.tsx` 维护。

---

## WebSocket 通信架构

WebSocket 与 REST 默认地址集中在 `src/utils/config.ts`，环境变量通过 Vite `import.meta.env.VITE_*` 注入。Rust livehouse 是房间运行时状态持有者，gateway 按 Redis 房间归属转发；`livehouse-user` 只负责账号/JWT/JWKS，`livehouse-api` 负责房间、成员、日更房间码、权限策略与音乐 HTTP API。

### 连接方式
- 连接 URL：`${wsUrl}/ws?roomId=${roomId}`，不包含密码或 access token
- `onopen` 第一帧发送 `session.authenticate`（可选账号 token、游客昵称、`guestId`、可选房间 `password` 和 `clientTimeMs`）；收到成功响应前不发送业务请求，成功后才处理 `room.snapshot`
- access token 只保存在 `auth-store` 内存中；refresh token 通过 `Alisten-Refresh-Token` 响应头下发并保存在 `localStorage`，刷新时放在同名请求头；HTTP 请求统一走 `src/utils/api-client.ts`（仅 `/api/house`、`/api/music` 请求携带 `X-Guest-Id` 游客标识，`/api/user` 账号接口不带以免触发额外 CORS 预检），有登录凭证时 401 最多刷新并重试一次。token 刷新后通过 `session.reauthenticate`（携带 `password` 与 `guestId`）续期
- 房间密码缺失或错误返回 `FORBIDDEN`（`请输入房间密码` / `房间密码错误`），保留服务端文案提示输入密码；私有房间非成员无密码时 `NOT_FOUND` 提示“房间不存在或需要邀请”；`session.revoked` 提示并断开，不自动重连
- 自动重连：**指数退避且不设次数上限**，3s → 6s → 12s → 24s → 30s(封顶)
- 心跳间隔：5 秒，发送 v2 `clock.ping` 请求并携带 `clientTimeMs`；服务端响应用于估计时钟偏移，同时兼作保活帧
- **不要**仅凭「未收到心跳响应」判断连接死活。失效检测依赖死连接 write 触发的 `onerror`/`onclose`，回前台时检查 `readyState`
- 自愈触发点：`utils/lifecycle.ts` 的 `lifecycle()`（visibilitychange/focus/blur）、`runtime.ts` 的 `online` 与 `pageshow` 事件。已有连接在回前台时先探活，避免无谓重连

### 消息格式（livehouse v2）

线上信封 `{ version: 2, kind, type, requestId?, data }` 与 DTO 定义于 `src/types/livehouse-protocol.ts`、`livehouse-worker/src/protocol.rs` 和 `livehouse-worker/src/model.rs`。

- 请求与响应通过 `requestId` 关联，事件无 `requestId`；所有业务数据放在 `data`
- 来源为 `netease` / `qq` / `kuwo`，ID 为字符串，时间和时长为毫秒整数
- 加入后先接收 `room.snapshot`；`queue.changed`、`playback.changed`、`members.changed`、`settings.changed`、`chat.created` 携带 `revision`
- 各领域独立丢弃旧 revision；同一 revision 可同时包含队列和播放变化。收到 `sync.required` 时用 `room.sync` 获取完整快照

队列增量只包含 `add/remove/like` 与 32 位 FNV-1a checksum；排序固定为 `likes` 降序、`queuedAtMs` 升序、`source/id` 升序。增量或心跳 checksum 不一致时通过 `queue.get` 单飞恢复。

### 消息路由机制

- Store 直接调用 `websocketStore.request(type, data)` 发送 v2 请求；该层处理 pending、超时与断线清理，写操作不自动重放
- Store 通过 `registerEventHandler` 订阅内部 DTO 事件；v2 的 snapshot/changed 事件由 WebSocket 层转换为播放、队列等局部快照后分发
- `protocol.error` 与失败响应统一弹 Toast；不得解析文案判断业务分支
- 实时请求仅包括队列、投票切歌、聊天、成员、设置和播放同步。不提供暂停、恢复或 seek
- 点歌、搜索、歌单与推荐统一走 `utils/api.ts` 的 HTTP 请求；点歌和推荐无需登录（游客通过 `X-Guest-Id` 标识），携带 `roomStore.state.password` 作为房间密码，点歌还携带 `userName` 和 `guestId`
- 加入后的 `room.snapshot` 已包含播放、队列、成员和设置，不要在每次连接后重复请求这四类快照

### 房间可见性与邀请

- 登录可选：游客身份使用本地持久化 `guestId`（`utils/guest.ts`，存于 `localStorage` 的 `alisten_guest_id`），游客昵称通过 `POST /api/house/guest-profile` 保存到服务端
- 创建房间提交 `name`、`desc`、`visibility` 和可选 `password`、`ownerName`；`RoomInfo` 使用 `visibility` 并包含 `hasPassword`，`roomStore.state.password` 仅保存在客户端用于 WS 认证与点歌/推荐，创建接口只走显式 `CreateRoomRequest`
- 房间列表展示服务端可见结果：公开房间 + 当前身份（Bearer 或 `X-Guest-Id`）所属私有房间；`?houseId=` 深链若不在列表中则回退 `getRoom(id)` 获取
- 私有房间可通过 6 位房间码接受邀请成为成员（成员进房免房间密码），也可在加入弹窗输入房间密码进入；前端不解析 `/invite/<code>`
- 大厅对所有人显示“加入房间”和“创建房间”；房主/管理员（含游客）可在房间设置设置、清除房间密码，并读取当天房间码复制，分享弹窗同样只复制房间码

---

## 播放器同步机制

- `startedAtMs`：当前歌曲开始播放的服务器时间戳
- 「正在播放」只有 `currentSong` 一个来源；`queue.updated` 只替换等待队列
- `clockOffsetMs`：由心跳及用户更新响应估计，优先取往返时延最小的样本
- 播放位置按 `Date.now() + clockOffsetMs - startedAtMs` 推导，clamp 到 `[0, durationMs]` 后写入 `<audio>.currentTime`；服务端不提供暂停和 seek
- 播放开始时间可能领先约 200ms：负数进度应等待开始，不要误判为时钟错误
- 按 `durationMs` 停止播放；UI `Song.duration` 全程为毫秒
- `<audio>` 事件（`loadedmetadata`、`timeupdate`、`error` 等）+ 播放中 100ms 定时器驱动 `playerStore` 进度；进度条视觉用 rAF 以最高 30 FPS 插值，后台标签页停止视觉更新

---

## 移动端与性能适配

- `compact()` 读取响应式 `windowSize().width <= 767`，不做 UA 嗅探
- 根布局、底部导航与弹窗使用 `env(safe-area-inset-*)`
- 移动底部 tab 依次为聆听、搜索、待播、聊天
- `performanceStore` 管理四级性能模式（`high` / `medium` / `low` / `off`）；`motionDuration()` 和 `reduceMotion()` 返回考虑系统偏好与性能等级后的值（单位 ms，`off` 或系统减少动态效果时为 0），CSS transition/animation 时长使用它

---

## 环境变量与静态部署

- Vite 原生读取 `frontend/.env*` 中的 `VITE_WS_URL`、`VITE_API_URL`、`VITE_APP_NAME`（`vite dev` 读 `.env.development`，`vite build` 读 `.env.production` 及 `.env.local` 等，控制台环境变量优先）
- `npm run build` 直接执行 `vite build` 输出 `dist/`；`public/_headers` 和 `public/sw.js` 原样复制进 `dist/`
- 不实现 Service Worker 离线缓存和更新提示。`public/sw.js` 仅注销线上遗留的旧 worker、清理 precache 并刷新页面一次

---

## 代码与 Git 约定

### ESLint 风格
项目使用 `@antfu/eslint-config`（开启 `jsx`）：
- 字符串统一单引号（`'`），禁止语句末尾分号，2 空格缩进
- 1tbs 大括号风格
- 提交前运行 `npm run lint:fix`

### 命名约定
- 组件文件：kebab-case（如 `chat-panel.tsx`），组件名：PascalCase（如 `ChatPanel`）
- 组合式函数/Store：`useXxx` / `XxxStore`
- 路径别名：`@/` 映射到 `src/`（配置在 `tsconfig.json` 与 `vite.config.ts`）

### Git 约定
简洁 Conventional Commits：`feat:` / `fix:` / `docs:` / `style:` / `refactor:` / `perf:`。

### AI 代理工作方式
- 先读后改，变更最小化，不做无关重命名或大面积格式化
- 不编辑 `dist/` 或 `node_modules/`
- 状态集中在 `src/stores/`，改动注意影响面；新增动画考虑 `performanceStore` 降级
- 桌面与移动布局（`compact()`）都要兼顾
