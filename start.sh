#!/usr/bin/env bash
# 一键启动（Linux / macOS）
set -e

cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  echo "未检测到 Node.js，请先安装 18 或以上版本：https://nodejs.org"
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "首次运行，正在安装依赖…"
  npm install --omit=dev
fi

echo "启动中，默认端口 ${PORT:-8787}"
exec node server/index.js
