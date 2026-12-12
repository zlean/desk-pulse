# DeskPulse — 跨平台 3D 萌宠挂件与开放式桌面强提醒网关

**DeskPulse** 是一款面向 **Windows & macOS** 的商业级桌面伴侣与开放式强提醒交互应用：将高颜值 3D 潮玩萌宠 / VisionOS 液态玻璃静态挂件与本地推送交互网关融为一体，让你的 AI Agent、脚本、监控系统或业务服务都能随时触达你并拿到实时决策反馈。

---

## 下载与安装指南（Windows / macOS 全平台）

前往本仓库的 **Releases** 页面下载对应系统的安装包：

| 平台与芯片 | 推荐安装包 | 备选包 |
| --- | --- | --- |
| **Windows 10/11 (x64)** | `DeskPulse-x.x.x-win-x64-setup.exe`（标准安装向导，带快捷方式） | `DeskPulse-x.x.x-win-x64-portable.exe`（免安装便携版） |
| **macOS Apple Silicon（M1 / M2 / M3 / M4）** | `DeskPulse-x.x.x-mac-arm64.dmg` | `DeskPulse-x.x.x-mac-arm64.zip` |
| **macOS Intel 芯片** | `DeskPulse-x.x.x-mac-x64.dmg` | `DeskPulse-x.x.x-mac-x64.zip` |

> **如何查看 Mac 芯片类型**：点击屏幕左上角  →「关于本机」，查看「芯片」为 `Apple M1/M2/M3/M4` 请下载 `arm64`，为 `Intel` 请下载 `x64`。

### macOS 安装与签名提示解决（重要）

本应用为私有自用项目，未购买 Apple 付费开发者公证证书（CI 已进行 Ad-hoc 本地签名）。首次从浏览器下载打开时，macOS Gatekeeper 会给下载文件附加 `com.apple.quarantine` 隔离属性，从而提示：

- **“DeskPulse”已损坏，无法打开。你应该将它移到废纸篓。**
- 或 **无法打开“DeskPulse”，因为无法验证开发者。**

这并非安装包损坏，按下面任一方式清除隔离属性即可正常使用：

#### 方式一：终端一键放行（推荐，最彻底）

1. 双击 `.dmg`，将 **DeskPulse.app** 拖进 **应用程序（Applications）** 文件夹。
2. 打开「终端（Terminal）」，复制执行下面这条命令（需输入开机密码，输入时终端不显示星号，输完回车即可）：

```bash
sudo xattr -rd com.apple.quarantine /Applications/DeskPulse.app
```

> 也可以直接执行不带 `sudo` 的完整清除命令：
> ```bash
> xattr -cr /Applications/DeskPulse.app
> ```

3. 如果双击 `.dmg` 本身就被拦截，先对下载目录里的 `.dmg` 清除隔离属性再打开：

```bash
xattr -cr ~/Downloads/DeskPulse-*.dmg
```

4. 若个别 macOS 版本在清除隔离属性后仍提示代码签名校验失败，执行本地重签命令后即可打开：

```bash
codesign --force --deep --sign - /Applications/DeskPulse.app
```

#### 方式二：系统设置图形界面放行（适用于“无法验证开发者”提示）

1. 尝试双击打开一次 DeskPulse，关闭拦截弹窗。
2. 打开 **系统设置 → 隐私与安全性**，向下滚动到「安全性」区域，点击 DeskPulse 右侧的 **「仍要打开」** 并输入密码确认。

#### macOS 首次运行系统权限说明

- **本地网络（Local Network）**：建议点击「允许」，用于接收局域网其他设备 / Docker / 服务器推送的强提醒。
- **麦克风（Microphone）**：仅在使用语音速记待办 / 随手记时申请，不用可忽略。

### Windows 安装提示说明

- **SmartScreen 蓝屏提示**：首次运行未签名的 `.exe` 时，如弹出「Windows 已保护你的电脑」，点击 **「更多信息」→「仍要运行」** 即可。
- **Windows 防火墙提示**：首次启动询问网络访问权限时，勾选 **「专用网络」→「允许访问」**，以便同一局域网下的其他设备、WSL 或 Docker 容器向本机 `47890` 端口推送强提醒。

---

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

---

## 本地开发与打包

```bash
# 开发运行
npm install
npm run dev

# 打包 Windows（生成 NSIS 安装包 + 免安装绿色便携版 .exe，输出到 dist/）
npm run dist:win

# 打包 macOS（需在 macOS 机器上运行，生成 arm64 + x64 的 .dmg 与 .zip，输出到 dist/）
npm run dist:mac
```

> **云端双平台自动发布**：仓库已内置 [.github/workflows/build.yml](.github/workflows/build.yml)，推送 `v*` 标签（如 `git tag v0.2.0 && git push origin v0.2.0`）或在 Actions 页面点击「Run workflow」，即可在 GitHub 云端同时构建 Windows（x64）+ macOS（arm64 & x64）全套安装包，并自动附加到对应 Release。

---

## 开放 HTTP API 速查（默认监听 `0.0.0.0:47890`，支持本机及局域网 / Docker / WSL 推送）

- `GET /api/v1/health` — 健康检查、局域网可访问地址与待处理计数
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
      "args": ["<你的安装路径或源码路径>/mcp/server.mjs"],
      "env": {
        "DESKPULSE_URL": "http://127.0.0.1:47890"
      }
    }
  }
}
```
