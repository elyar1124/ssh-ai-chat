#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$SCRIPT_DIR"

echo "==> 检查运行环境 (Node.js / Python3)..."
if ! command -v node >/dev/null 2>&1; then
  echo "错误：未检测到 Node.js，请先安装 Node.js >= 18" >&2
  exit 1
fi
if ! command -v python3 >/dev/null 2>&1; then
  echo "警告：未检测到 python3，部分远程扫描/Skills/PTY 功能将受限" >&2
fi

NODE_VER="$(node -v)"
echo "    Node.js: $NODE_VER"

echo "==> 安装依赖..."
npm install --omit=dev

echo "==> 运行本机 Agent 扫描与配置向导..."
node "$SCRIPT_DIR/scripts/setup.mjs" "$@"

# Optional systemd service installation when running as root on Linux with systemd
if [[ "$(uname -s)" == "Linux" ]] && command -v systemctl >/dev/null 2>&1 && [[ "$(id -u)" -eq 0 ]]; then
  INSTALL_SVC="n"
  if [[ -t 0 ]] && [[ "$*" != *"--yes"* ]]; then
    read -r -p "是否安装/更新 systemd 后台服务 (ssh-ai-chat.service) 并设为开机自启？[y/N]: " INSTALL_SVC
  fi
  if [[ "${INSTALL_SVC,,}" == "y" || "${INSTALL_SVC,,}" == "yes" ]]; then
    NODE_BIN="$(command -v node)"
    cat > /etc/systemd/system/ssh-ai-chat.service <<EOF
[Unit]
Description=SSH AI Chat Mobile PWA Server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
WorkingDirectory=$SCRIPT_DIR
EnvironmentFile=-$SCRIPT_DIR/.env
ExecStart=$NODE_BIN $SCRIPT_DIR/server/index.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
    systemctl daemon-reload
    systemctl enable --now ssh-ai-chat.service
    echo "==> ssh-ai-chat.service 已启动！"
  fi
fi
