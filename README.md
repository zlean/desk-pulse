# DeskPulse — 跨平台 3D 萌宠挂件与开放式桌面强提醒网关

**DeskPulse** 是一款面向 **Windows & macOS** 的商业级桌面伴侣与开放式强提醒交互应用：将高颜值 3D 潮玩萌宠 / VisionOS 液态玻璃静态挂件与本地推送交互网关融为一体，让你的 AI Agent、脚本、监控系统或业务服务都能随时触达你并拿到实时决策反馈。

## 核心特性

- **三种桌面形态自由切换**
  - **灵动 3D 萌宠**：内置三款工作室布光 + PBR 潮玩质感 3D 萌宠（Mochi 糯米机甲、Kumo 云朵灵狐、Astra 星澄小灵），支持 **AI 潮玩 3D 形象工坊**（零额外收费，复用对话模型或内置语义引擎即时定制 3D 潮玩）与本地 `.glb` 模型拖拽导入。
  - **精致液态玻璃静态挂件**：三款桌搭美学挂件（灵动脉冲胶囊、极简桌搭时钟、流光微雕状态球）。
  - **消息唤起模式（静默模式）**：平时完全隐藏零打扰，有强提醒或到期 Todo 自动探头出现，处理完毕优雅隐退。
- **商业级四象限防裁切交互气泡**
  - 自动感知挂件所在屏幕象限，气泡永远向屏幕内侧弹性展开。
  - 支持 **强确认、单选审批、多选标签、文本输入、选项+回复输入** 以及 **消息内裸链接 / Markdown 链接 / 链接按钮一键安全跳转**。
- **四种外部应用无缝接入方式**
  1. **HTTP Webhook + 异步回调**：推送时指定 `callback.url`（支持自定义 Method / Headers / Metadata），用户操作后自动异步回传并支持 3 次退避重试与手动重发。
  2. **同步阻塞等待（Sync Wait）**：请求携带 `waitForResponse: true`，挂起连接直到用户点选或回复后直接返回结果 JSON。
  3. **官方 MCP Server**：`mcp/server.mjs` 可直接接入 Claude Desktop / Codex / Cursor / T3 Code，提供 `desk_notify`、`desk_ask_user`、`desk_add_todo`、`desk_list_todos`、`desk_add_note`、`desk_list_notes`。
  4. **命令行 CLI 工具**：`cli/deskpulse.mjs` 一行命令发提醒、等回复、加待办或记笔记。
- **AI 个人助手（Todo 强提醒 + 日常随手记 + 全局桌面速记浮窗）**
  - 按 `Alt+Shift+P` 随时唤起 Spotlight 悬浮速记条，支持自然语言文本或普通麦克风录入，通过配置的 OpenAI 兼容小模型（支持 OpenAI / DeepSeek / 通义千问 / 硅基流动 / 智谱 / 本地 Ollama）自动纠错拆解为带定时提醒的 Todo 和分类日常随手记。

## 快速启动

```bash
npm install
npm run dev
```

## 打包 Windows & macOS 安装包

```bash
# Windows（生成 NSIS 安装包 + 免安装绿色便携版 .exe，输出到 dist/）
npm run dist:win

# macOS（需在 macOS 机器上运行，生成 arm64 + x64 的 .dmg 与 .zip，输出到 dist/）
npm run dist:mac
```

> 若手头只有 Windows 电脑但想同时打 macOS `.dmg` 包：仓库已内置 [.github/workflows/build.yml](.github/workflows/build.yml)，推送到 GitHub 后在 Actions 页面点击「Run workflow」或推送 `v*` 标签，即可在云端同时构建 Windows + macOS 双端安装包并下载产物。

## 开放 HTTP API 速查（默认监听 `0.0.0.0:47890`，支持本机及局域网/Docker/WSL 推送）

- `GET /api/v1/health` — 健康检查与待处理计数
- `POST /api/v1/notify` — 推送桌面强提醒（支持异步 `callback` 与同步 `waitForResponse: true`）
- `GET /api/v1/notifications` / `GET /api/v1/notifications/:id` — 查询通知与响应结果
- `POST /api/v1/notifications/:id/cancel` — 取消过期/无须处理的待处理气泡
- `GET / POST /api/v1/todos`、`PATCH / DELETE /api/v1/todos/:id` — 待办管理接口
- `GET / POST /api/v1/notes`、`PATCH / DELETE /api/v1/notes/:id` — 日常随手记与检索接口
- `POST /api/v1/debug/callback-echo` — 内置回调调试接收器（在控制台实时查看收到的回调 JSON）

## MCP Server 接入示例

```json
{
  "mcpServers": {
    "deskpulse": {
      "command": "node",
      "args": ["D:/AiProject/desk-pulse/mcp/server.mjs"],
      "env": {
        "DESKPULSE_URL": "http://127.0.0.1:47890"
      }
    }
  }
}
```
