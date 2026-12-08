# SSH AI Chat

A mobile-first **Multi-Agent AI Chat + SSH Remote Control PWA** designed for iPhone and mobile browsers. Drive **Antigravity (`agy`)**, **Codex CLI (`codex`)**, **Claude Code (`claude`)**, **OpenCode (`opencode`)**, **Gemini CLI (`gemini`)**, and **Shell** on local or remote SSH hosts (InstaBox, Linux servers, or your own Mac/PC) with a studio-grade mobile experience.

专为手机端（iPhone / Android PWA）打造的 **多 Agent AI 对话 + SSH 远程控制台**，支持自动扫描、灵活接入与一键更新远端/本机上的 **Antigravity (`agy`)**、**Codex CLI**、**Claude Code**、**OpenCode**、**Gemini CLI** 与 **Shell**，并支持跨 Agent 上下文接力与 Skills 统一同步。

---

## Features / 核心特性

* **Multi-Agent Auto-Detection & Dynamic Switching（多 Agent 自动扫描与按主机动态接入）**
  * Built-in adapters for **Antigravity (`agy`)**, **Codex**, **Claude Code**, **OpenCode**, **Gemini CLI**, and **Shell**.
  * **Interactive Setup Wizard** (`./install.sh` / `npm run setup`): scans installed CLI agents & versions on your machine and lets you pick which ones to enable.
  * **Per-Host Agent Configuration**: automatically probes each SSH host on connection and lets you toggle enabled agents per host right from the UI.
* **Agent Version Check & One-Tap Streaming Update / Install（Agent 版本检测与一键流式更新/安装）**
  * Compares each host's installed CLI version against npm registry latest releases (`v0.172.0 → v0.174.0`) and detects install method (`npm` / `bun` / `brew` / standalone binary) automatically.
  * One-tap **Update**, **Update All**, or **Install** missing agents (e.g., Gemini CLI) with a real-time SSE terminal log console and active-turn safety protection.
* **Cross-Agent Session Handoff（跨 Agent 无缝上下文接力）**
  * Switch freely between any enabled AI agents (e.g., Antigravity ↔ Codex ↔ Claude Code ↔ OpenCode) inside the same conversation.
  * Automatically tracks each agent's native session ID and performs **full or incremental delta context handoff** so you never lose context.
* **Prompt Queue, Mid-Turn Steer & 3-Tier Permissions（排队追问、中途引导与三档权限）**
  * Queue follow-up prompts while an agent is running (auto-dispatches on completion; edit/reorder/run-next anytime).
  * **Mid-Turn Steer（中途引导）**: immediately interrupt an in-flight turn and redirect the agent without losing context.
  * **3-Tier Permission Modes**: switch per conversation between **只读规划 (Plan)**, **沙箱编辑 (Safe)**, and **全自动 (Full)**, mapped to each CLI's native flags.
* **Cross-Agent Skills Sync & Manager（跨 Agent Skills 统一同步管理）**
  * Uses `~/.agents/skills` as a single source of truth and symlinks skills across **Antigravity**, **Codex**, **Claude Code**, **OpenCode**, and **Gemini CLI**.
  * Automatically discovers hub skills, Antigravity plugin skills, and local workspace/project skills (`SKILL.md`).
  * Supports one-tap **Sync All**, per-agent symlink toggling, mobile `SKILL.md` preview, and direct **GitHub repository Skill installation**.
* **Project Folder Grouping & Long-Press Drag Reordering（项目文件夹分组与长按拖拽排序）**
  * Organizes conversations by project directory (like Codex / Antigravity Desktop) with one-tap remote Git repository scanning.
  * Supports touch & mouse **long-press drag reordering** within folders, moving conversations across project folders, and reordering project groups.
  * Live **Inbox Status Indicators** (`running` / `done` / `error` / `paused_queue`) across conversations.
* **Obsidian & Alabaster Studio Mobile UI（Obsidian & Alabaster 移动端 PWA 界面）**
  * Streaming responses, Markdown/table rendering, one-tap code copy, collapsible Thinking blocks & Tool/Shell execution cards, and unified floating Command Dock.
  * Dark (Obsidian) & Light (Alabaster) themes, iOS Home Screen PWA standalone viewport & Dynamic Island safe-area optimization.
* **Model & Reasoning Effort Picker（动态模型与推理强度选择）**
  * Dynamically fetches available models from the target host (`codex`, `agy models`, `claude`, `opencode models`, `gemini`) with per-agent model & reasoning effort memory.
* **Usage & Quota Dashboard（用量与配额面板）**
  * Displays Codex account 5-hour & 7-day quota bars, reset countdowns, context window utilization, and cache hit rates.
  * Aggregates Antigravity CLI token usage across sessions (24h, all-time, and per-model breakdown).
* **Bidirectional File & Image Transfer（双向图片与文档传输）**
  * Upload photos, screenshots, or arbitrary files (up to 50MB) over SFTP/local directly from the chat composer (`+` button) or clipboard paste.
  * Images/files are natively attached where supported (`codex -i`, `opencode -f`), and newly created/modified output files automatically appear as one-tap preview & download cards.
  * Built-in remote **File Manager** tab (`对话 | 文件 | 终端`).
* **Computer CLI Session Sync & Resume（电脑端会话一键同步与续聊）**
  * Scans existing **Codex CLI / Desktop** (`~/.codex/sessions`) and **Antigravity CLI** (`~/.gemini/antigravity-cli/brain`) sessions on the host and resumes them from your phone.
* **Interactive SSH Terminal & Remote Desktop（内置交互式终端与远程桌面）**
  * Full `xterm.js` PTY terminal with mobile shortcut keys (`Esc`, `Tab`, `Ctrl+C`, `Ctrl+D`, arrow keys, font zoom) and optional noVNC remote desktop (`/desktop`).
* **Zero External CDN & Password Protection**
  * All frontend libraries are bundled and served locally; optional `APP_PASSWORD` cookie authentication protects public deployments.

---

## Quick Start / 快速开始

### Requirements
* Node.js `>= 18` (recommended `>= 20`)
* Python 3 on target hosts (used for fast agent/model/usage/skills/project probing)
* One or more supported CLI agents installed on your local or remote SSH hosts (`agy`, `codex`, `claude`, `opencode`, `gemini`)

### Option 1: One-Command Install & Agent Scan Wizard (Recommended / 推荐)

```bash
git clone https://github.com/elyar1124/ssh-ai-chat.git
cd ssh-ai-chat
./install.sh
```

The interactive wizard will:
1. Install production dependencies (`npm install --omit=dev`).
2. Scan your machine for all supported CLI agents (`agy`, `codex`, `claude`, `opencode`, `gemini`, `shell`) and show their detected versions.
3. Let you choose which agents to enable by default, configure `PORT` and `APP_PASSWORD`, and write `.env`.
4. Optionally register and start the `ssh-ai-chat.service` systemd daemon on Linux.

You can also re-run the scanner anytime:

```bash
# Interactive setup
npm run setup

# Read-only scan to see detected agents on this machine
node scripts/setup.mjs --scan

# Non-interactive setup enabling all detected agents
node scripts/setup.mjs --yes
```

### Option 2: Manual Setup / 手动配置

```bash
git clone https://github.com/elyar1124/ssh-ai-chat.git
cd ssh-ai-chat
npm install

# Copy and edit environment variables
cp .env.example .env
# Edit .env: set APP_PASSWORD and optional ENABLED_AGENTS (e.g. agy,codex,claude,opencode,shell)

# Start server
npm start
```

Open `http://localhost:3456` in your browser (or your LAN/Tailscale/HTTPS URL on iPhone Safari, then tap **Share → Add to Home Screen**).

---

## Deployment Tips / 公网部署建议

### 1. Run as a `systemd` Service (Linux)
Running `./install.sh` as `root` can create this automatically, or configure `/etc/systemd/system/ssh-ai-chat.service` manually:

```ini
[Unit]
Description=SSH AI Chat Mobile PWA Server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=root
Environment=HOME=/root
WorkingDirectory=/path/to/ssh-ai-chat
EnvironmentFile=-/path/to/ssh-ai-chat/.env
ExecStart=/usr/local/bin/node /path/to/ssh-ai-chat/server/index.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

### 2. Expose via HTTPS
* **Cloudflare Tunnel**: Point a public hostname in Cloudflare Zero Trust to `http://127.0.0.1:3456`.
* **InstaBox**: Run `instabox port publish <machine-name> 3456` (also automatically wakes sleeping InstaBox instances on visit).
* **Tailscale**: Access securely over your private Tailscale network without exposing public ports.

---

## Security Notes / 安全说明

* Always set a strong `APP_PASSWORD` before exposing the service to the public internet, and serve over **HTTPS** (Cloudflare Tunnel / Caddy / Nginx / InstaBox HTTPS).
* Host credentials and conversation history are stored locally in `data/state.json` (mode `0600`, ignored by Git). Never commit `.env` or `data/`.

---

## License

[MIT](./LICENSE)
