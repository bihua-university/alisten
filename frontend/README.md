# 壁画听歌房（Alisten）Web 前端

基于 **SolidJS 2** 和 **TypeScript** 的多人同步听歌 Web 应用。多人可在同一房间同步播放、点歌、看歌词、投票切歌与聊天。

本目录是 alisten monorepo 的前端部分，所有命令均在 `frontend/` 内执行。

## 功能

- 房间搜索与加入（登录可选，支持房间密码、房间码或链接）、游客/账号创建房间
- 网易云 / QQ 歌曲和歌单搜索、个性化推荐、点歌
- 同步播放、歌词、队列点赞 / 删除与切歌投票
- 聊天、在线成员、播放 / 搜索历史和导出
- 个人资料、Gravatar、外观、音量与性能设置
- 浏览器媒体会话（MediaSession）和自动播放被拦截后的手动恢复入口

## 开发和构建

要求 Node.js >= 22.12（建议 22.x，见 `.node-version`）。应用由 **Vite + `@solidjs/vite-plugin`** 直接构建。

```bash
npm ci
npm run dev          # 开发服务器：http://127.0.0.1:8790
npm run type-check   # tsc --noEmit
npm run lint         # eslint
npm run lint:fix     # 自动修复格式
npm run build        # 生产构建到 dist/
npm run preview      # 预览 dist/：http://127.0.0.1:8790
```

## 技术栈与结构

- **框架**：`solid-js@2.0.6` + `@solidjs/web@2.0.6`（DOM 渲染、`Show`/`For`/`Switch`/`Match`/`Errored`/`Portal`/`render`）
- **构建**：`vite` + `@solidjs/vite-plugin`，路径别名 `@/` 指向 `src/`
- **入口**：根目录 `index.html` -> `src/main.tsx`（初始化配置、存储、外观和账号后挂载 `App`）
- **样式**：`src/styles.css` 全局基础样式与工具类，内联样式统一通过 `src/styles.ts` 的 `css(...)` 生成 CSS 字符串；颜色、字号和动效参数在 `src/theme.ts`
- **图标**：`src/assets/icons/*.svg` 以 `?raw` 内联，由 `components/icon.tsx` 的 `Icon` 组件统一渲染（颜色通过 `currentColor` 控制）
- **状态管理**：模块级 `EventTarget` Store（`src/stores/`），组件通过 `src/hooks/use-store.ts` 的 `useStore` 桥接为 Solid Accessor
- **播放器**：`components/audio-engine.tsx` 使用原生 `<audio>` 输出，播放位置由服务器 `startedAtMs` 和校时偏移推导

### 目录

```
frontend/
├── index.html
├── vite.config.ts
├── src/
│   ├── main.tsx               # Web 启动入口
│   ├── app.tsx                # 主界面、导航、房间切换与桌面右侧栏
│   ├── theme.ts               # 语义颜色、字号、动效与响应式参数
│   ├── styles.ts / styles.css # css() 样式合并工具与全局 CSS
│   ├── hooks/use-store.ts     # EventTarget Store -> Solid Accessor
│   ├── stores/                # 播放同步、队列、聊天、livehouse v2 WebSocket 等 Store
│   ├── components/            # 播放器、歌词、搜索、队列、聊天、历史、房间与设置
│   ├── types/                 # UI 类型与 livehouse-protocol.ts v2 协议类型
│   └── utils/                 # API、配置、localStorage、生命周期与浏览器能力封装
├── public/                    # manifest、图标、Cloudflare _headers、旧缓存注销 sw.js
└── .env.development / .env.production
```

WebSocket 使用无限指数退避重连、心跳校时和回前台探活。播放位置由服务器开始时间推导；相同歌曲快照复用已加载音频。浏览器以实际 `audio.play()` 结果确认播放；被拦截时显示恢复提示，底部保留手动播放按钮。

## Cloudflare Pages

可直接部署为静态站点：

| 配置 | 值 |
| --- | --- |
| 根目录 | `frontend` |
| 构建命令 | `npm run build`（即 `vite build`） |
| 输出目录 | `dist` |
| Node.js | `22`（>= 22.12） |

`vite build` 自动读取 `.env.production`、`.env.local` 等文件中的 `VITE_WS_URL`、`VITE_API_URL`、`VITE_APP_NAME`（控制台同名环境变量优先），编译进 JS bundle。这些变量公开可见，不应存放密钥。`vite dev` 同样读取 `.env.development` 等文件。

`public/` 下的 `_headers`、`sw.js`、`manifest.webmanifest`、`icon.png` 会原样复制到 `dist/`：

- `assets/` 下带内容哈希的 JS/CSS 在 `_headers` 中缓存一年，`index.html` 和 `manifest.webmanifest` 为 `no-cache`。
- `sw.js` 只用于注销线上遗留的旧 Service Worker、清理旧 precache 并刷新页面一次，不做离线缓存。

## 验证与协作

提交前运行 `npm run type-check`、`npm run lint` 和 `npm run build`。界面通过实际浏览器人工检查，不新增 UI 单元测试或布局断言。界面规范见 [DESIGN.md](DESIGN.md)，工程约定见 [AGENTS.md](AGENTS.md)。
