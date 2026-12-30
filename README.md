# DeskPulse — 全平台 3D 萌宠挂件与开放式桌面强提醒网关

**DeskPulse** 是一款面向 **Windows、macOS 与 Linux** 全平台的商业级桌面伴侣与开放式强提醒交互应用：将高颜值 3D 潮玩萌宠 / VisionOS 液态玻璃静态挂件与本地推送交互网关融为一体，让你的 AI Agent、脚本、监控系统或业务服务都能随时触达你并拿到实时决策反馈。

---

## 下载与安装指南（Windows / macOS / Linux 全平台全架构）

前往本仓库的 **Releases** 页面下载对应系统与芯片架构的安装包（共 16 个全平台构建产物）：

| 操作系统与芯片架构 | 推荐安装包 | 其他格式 / 便携版 |
| --- | --- | --- |
| **Windows 10/11 (x64)** | `DeskPulse-x.x.x-win-x64-setup.exe`（标准安装向导） | `DeskPulse-x.x.x-win-x64-portable.exe`（免安装便携版） |
| **Windows 11 ARM (arm64)** | `DeskPulse-x.x.x-win-arm64-setup.exe`（骁龙 / ARM 虚拟机） | `DeskPulse-x.x.x-win-arm64-portable.exe` |
| **macOS Apple Silicon（M1–M4）** | `DeskPulse-x.x.x-mac-arm64.dmg` | `DeskPulse-x.x.x-mac-arm64.zip` |
| **macOS Intel 芯片（x64）** | `DeskPulse-x.x.x-mac-x64.dmg` | `DeskPulse-x.x.x-mac-x64.zip` |
| **Linux x64（Ubuntu / Debian / Deepin / UOS）** | `DeskPulse-x.x.x-linux-amd64.deb` | `x86_64.AppImage` / `x64.tar.gz` |
| **Linux x64（Fedora / RHEL / openSUSE）** | `DeskPulse-x.x.x-linux-x86_64.rpm` | `x86_64.AppImage` / `x64.tar.gz` |
| **Linux x64（通用免安装 / Arch / Nix）** | `DeskPulse-x.x.x-linux-x86_64.AppImage` | `DeskPulse-x.x.x-linux-x64.tar.gz` |
| **Linux ARM64（树莓派 / 飞腾 / 鲲鹏 / ARM VM）** | `DeskPulse-x.x.x-linux-arm64.deb` / `arm64.AppImage` | `aarch64.rpm` / `arm64.tar.gz` |

---

### macOS 安装与签名提示解决（重要）

本应用为私有自用项目，未购买 Apple 付费开发者公证证书（CI 已内置 Ad-hoc 本地签名）。首次从浏览器下载打开时，macOS Gatekeeper 会给下载文件附加 `com.apple.quarantine` 隔离属性，从而提示：

- **“DeskPulse”已损坏，无法打开。你应该将它移到废纸篓。**
- 或 **无法打开“DeskPulse”，因为无法验证开发者。**

这并非安装包损坏，按下面任一方式清除隔离属性即可正常使用：

#### 方式一：终端一键放行（推荐，最彻底）

1. 双击 `.dmg`，将 **DeskPulse.app** 拖进 **应用程序（Applications）** 文件夹。
2. 打开「终端（Terminal）」，复制执行下面这条命令（需输入开机密码，输入时终端不显示星号，输完回车即可）：

```bash
sudo xattr -rd com.apple.quarantine /Applications/DeskPulse.app
```

> 也可以直接执行不带 `sudo` 的清除命令：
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

---

### Linux 安装与运行说明（Ubuntu / Debian / Fedora / Arch 等）

#### 1. `.deb` 安装（Ubuntu / Debian / Mint / Deepin / UOS / 麒麟，推荐）

```bash
sudo apt install ./DeskPulse-x.x.x-linux-amd64.deb
# ARM64 请替换为 DeskPulse-x.x.x-linux-arm64.deb
```

#### 2. `.rpm` 安装（Fedora / RHEL / CentOS / openSUSE）

```bash
sudo dnf install ./DeskPulse-x.x.x-linux-x86_64.rpm
# 或 openSUSE: sudo zypper install ./DeskPulse-x.x.x-linux-x86_64.rpm
# ARM64 请替换为 DeskPulse-x.x.x-linux-aarch64.rpm
```

#### 3. `.AppImage` 免安装运行（全发行版通用）

```bash
chmod +x DeskPulse-x.x.x-linux-x86_64.AppImage
./DeskPulse-x.x.x-linux-x86_64.AppImage
```

> **Ubuntu 24.04+ 运行 AppImage 常见问题**：
> - 若提示缺少 `libfuse.so.2`，安装 `sudo apt install libfuse2t64` 或追加 `--appimage-extract-and-run` 运行。
> - 若提示 Chromium SUID sandbox / AppArmor 权限错误，推荐直接使用 `.deb` 安装，或在启动 AppImage / `.tar.gz` 时加上 `--no-sandbox`：
>   ```bash
>   ./DeskPulse-x.x.x-linux-x86_64.AppImage --no-sandbox
>   ```
> - 透明桌面挂件依赖桌面合成器（GNOME / KDE Plasma / XFCE 合成器默认已开启）；若使用极简平铺窗口管理器（如 i3），建议开启 `picom` 等合成器以获得完美透明边缘。

---

### Windows 安装提示说明

- **SmartScreen 蓝屏提示**：首次运行未签名的 `.exe` 时，如弹出「Windows 已保护你的电脑」，点击 **「更多信息」→「仍要运行」** 即可。
- **Windows 防火墙提示**：首次启动询问网络访问权限时，勾选 **「专用网络」→「允许访问」**，以便同一局域网下的其他设备、WSL 或 Docker 容器向本机 `47890` 端口推送强提醒。

---

## 核心特性

- **三种桌面形态自由切换**
  - **灵动 3D 萌宠**：内置三款工作室布光 + PBR 潮玩质感 3D 萌宠（Mochi 糯米机甲、Kumo 云朵灵狐、Astra 星澄小灵），支持 **AI 潮玩 3D 形象工坊**（零额外收费，复用对话模型或内置语义引擎即时定制 3D 潮玩）与本地 `.glb` 模型拖拽导入。
  - **精致液态玻璃静态挂件**：三款桌搭美学挂件（灵动脉冲胶囊、极简桌搭时钟、流光微雕状态球）。
  - **消息唤起模式（静默模式）**：平时完全隐藏零打扰，有强提醒或到期 Todo 自动探头出现，处理完毕优雅隐退。
- **商业级四象限防裁切交互气泡 + 勿扰模式**
  - 自动感知挂件所在屏幕象限，气泡永远向屏幕内侧弹性展开；支持 **Markdown 格式渲染**（标题、粗体/斜体、行内代码、列表、引用、链接按钮安全跳转）、**气泡折叠暂存**、**任意异步通知一键延后（10m / 30m / 1h）**、**超时倒计时条** 与 **键盘快捷键 / 语音回复**。
  - 支持 **强确认、单选审批、多选标签、文本输入、选项+回复输入**。
  - 支持 **勿扰模式（DND）**：支持 30 分钟 / 1 小时 / 2 小时 / 持续开启，自动静音并收起非紧急气泡，支持配置 `urgent` 紧急提醒穿透；系统托盘、控制台、萌宠悬浮坞、Spotlight `/dnd` 命令、HTTP API、MCP 与 CLI 全端联动。
- **全协议外部应用与 AI Agent 无缝接入**
  1. **HTTP Webhook + HMAC 回调**：推送时指定 `callback.url`（支持自定义 Method / Headers / Metadata 及可选 `callback.secret` 自动附加 `X-DeskPulse-Signature` HMAC-SHA256 签名），用户操作后自动异步回传并支持 3 次退避重试与手动重发。
  2. **远端多频道出向 SSE 订阅**：主动出向连接内网/公网 SSE 服务，免疫 Wi-Fi 换 IP 与入站防火墙，自动持久化事件位点断线续传。
  3. **同步阻塞等待（Sync Wait）**：请求携带 `waitForResponse: true`，挂起连接直到用户点选或回复后直接返回结果 JSON。
  4. **双模官方 MCP Server（内置 Streamable HTTP `/mcp` + 独立零依赖 Stdio）**：
     - **HTTP MCP（零 Node 依赖）**：直连 `http://127.0.0.1:47890/mcp`，Claude Code / Codex / Cursor 一行命令接入。
     - **Stdio MCP**：内置单文件打包的 `out/mcp/server.mjs`（无需 `node_modules`），自动发现 `~/.deskpulse/runtime.json` 端口与 Token。
     - 提供 **18 个完整工具**（`desk_status`、`desk_notify`、`desk_ask_user`、`desk_list_notifications`、`desk_cancel_notification`、`desk_set_dnd`、`desk_capture`、`desk_add_todo`、`desk_list_todos`、`desk_update_todo`、`desk_delete_todo`、`desk_run_todo`、`desk_list_script_runs`、`desk_cancel_script_run`、`desk_add_note`、`desk_list_notes`、`desk_update_note`、`desk_delete_note`）与 4 个只读资源。
  5. **命令行 CLI 工具**：`cli/deskpulse.mjs` 自动发现运行端口与 Token，一行命令发提醒、等回复、切勿扰、加待办/脚本、速记或记笔记。
- **AI 个人助手（Todo 强提醒 + Python 定时脚本 + 日常随手记 + Spotlight 桌面速记）**
  - 按 `Alt+Shift+P` 随时唤起 Spotlight 多行速记浮窗，支持自然语言文本、斜杠命令（`/dnd 30m`、`/dnd off`、`/pet`、`/widget`、`/ghost`）或麦克风语音录入，AI 解析结果支持行内二次编辑后一键入库。
  - **定时任务联动 Python 脚本**：支持单次 / 每小时 / 每天 / 工作日 / 每周 / 固定间隔 / **多段分号 Cron 表达式**（如 `0,30 10-17 * * *; 0 18 * * *`），支持暂停/恢复周期调度、标签检索、一键导出/导入备份；每个定时任务可挂载本地 `.py` 脚本文件或内联 Python 代码，支持「**通知并同时执行脚本**」「**先跑脚本再带结果通知**」「**仅静默执行（失败告警）**」三种模式。

---

## 本地开发与全平台打包

```bash
# 开发运行
npm install
npm run dev

# Windows（NSIS 安装包 + 便携绿色版 .exe）
npm run dist:win         # x64
npm run dist:win:arm64   # arm64

# macOS（需在 macOS 运行，生成 arm64 + x64 的 .dmg 与 .zip）
npm run dist:mac

# Linux（需在 Linux 运行，生成 AppImage + deb + rpm + tar.gz）
npm run dist:linux       # x64
npm run dist:linux:arm64 # arm64
```

> **云端全平台自动发布**：仓库已内置 [.github/workflows/build.yml](.github/workflows/build.yml)，推送 `v*` 标签或在 Actions 页面点击「Run workflow」，即可在 GitHub 云端并行构建 **Windows (x64/arm64) + macOS (arm64/x64) + Linux (x64/arm64)** 全部 16 个安装包，直传 Release（0 MB Actions Artifact 额度占用）并自动生成 `SHA256SUMS.txt` 校验文件。

---

## 开放 HTTP API 速查（默认监听 `0.0.0.0:47890`，支持本机及局域网 / Docker / WSL 推送）

- `GET /api/v1/health` — 健康检查、局域网可访问地址、勿扰状态与待处理计数
- `POST /mcp` — 内置 Streamable HTTP MCP 服务端点（免 Node 零配置接入 Claude Code / Codex / Cursor）
- `GET / POST /api/v1/dnd` — 查询或开关勿扰模式（支持 `minutes` / `until` / `allowUrgent`）
- `POST /api/v1/capture` — AI / 本地自然语言速记解析与一键入库（`commit: true`）
- `POST /api/v1/notify` — 推送桌面强提醒（支持异步 `callback` + HMAC 签名与同步 `waitForResponse: true`）
- `GET /api/v1/notifications` / `GET /api/v1/notifications/:id` — 查询通知与响应结果（支持 `?q=&urgency=&status=` 过滤）
- `POST /api/v1/notifications/:id/cancel` / `retry-callback` — 取消待处理气泡或重发失败回调
- `GET / POST /api/v1/todos`、`GET / PATCH / DELETE /api/v1/todos/:id` — 待办与 Python 脚本定时任务管理接口（支持 `paused` 暂停调度与 `?q=` 检索）
- `POST /api/v1/todos/:id/run` — 手动触发定时任务（支持 `mode: "full" | "script_only"` 与 `wait: true`）
- `GET /api/v1/script-runs`、`GET /api/v1/script-runs/:id`、`POST /api/v1/script-runs/:id/cancel` — 查询或停止定时 Python 脚本执行
- `GET / POST /api/v1/notes`、`PATCH / DELETE /api/v1/notes/:id` — 日常随手记与检索接口
- `POST /api/v1/debug/callback-echo` — 内置回调调试接收器（在控制台实时查看收到的回调 JSON）

## MCP Server 接入示例

### 方式一：Streamable HTTP（推荐 · 免 Node 零配置）

```bash
# Claude Code 一键接入
claude mcp add --transport http deskpulse http://127.0.0.1:47890/mcp
```

```toml
# OpenAI Codex CLI (~/.codex/config.toml)
[mcp_servers.deskpulse]
url = "http://127.0.0.1:47890/mcp"
```

### 方式二：本地 Stdio MCP（支持自动发现 `~/.deskpulse/runtime.json` 端口与 Token）

```json
{
  "mcpServers": {
    "deskpulse": {
      "command": "node",
      "args": ["<DeskPulse 控制台「接入与调试」中复制的 out/mcp/server.mjs 路径>"]
    }
  }
}
```

## CLI 常用示例

```bash
node cli/deskpulse.mjs status
node cli/deskpulse.mjs notify --title "构建完成" --message "查看 [日志](https://github.com)" --actions "ok:知道了:primary"
node cli/deskpulse.mjs dnd on --minutes 60
node cli/deskpulse.mjs capture "每天10点到18点每半小时提醒喝水" --commit
node cli/deskpulse.mjs todo list
```
