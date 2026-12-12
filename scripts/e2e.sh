#!/usr/bin/env bash
# 一条命令跑真实无头浏览器 E2E：自动安装 e2e 依赖、启动临时服务、执行 e2e/smoke.mjs。
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
AURA_BIN="${AURA:-aura}"
if [ ! -d e2e/node_modules/playwright ]; then
  echo "安装 e2e 依赖..."
  (cd e2e && npm install --no-audit --no-fund)
fi
PORT="${E2E_PORT:-8799}"
for p in $(seq "$PORT" $((PORT + 20))); do
  if ! (exec 3<>"/dev/tcp/127.0.0.1/$p") 2>/dev/null; then PORT="$p"; break; fi
done
WS="$(mktemp -d)"
LOG="$(mktemp)"
PRISM_WORKSPACE="$WS" PORT="$PORT" HOST=127.0.0.1 "$AURA_BIN" run --grant network >"$LOG" 2>&1 &
PID=$!
cleanup() { kill "$PID" 2>/dev/null || true; wait "$PID" 2>/dev/null || true; rm -rf "$WS" "$LOG"; }
trap cleanup EXIT
for _ in $(seq 1 80); do
  curl -fsS "http://127.0.0.1:$PORT/api/health" >/dev/null 2>&1 && break
  sleep .25
done
curl -fsS "http://127.0.0.1:$PORT/api/health" >/dev/null || { echo "服务启动失败"; tail -30 "$LOG"; exit 1; }
BASE_URL="http://127.0.0.1:$PORT" E2E_SHOTS="${E2E_SHOTS:-e2e/screenshots}" node e2e/smoke.mjs
if [ ! -f e2e/fixtures/long-tech.pdf ]; then (cd e2e && node make-pdf.mjs); fi
BASE_URL="http://127.0.0.1:$PORT" E2E_SHOTS="${E2E_SHOTS:-e2e/screenshots}" node e2e/pdf.mjs
BASE_URL="http://127.0.0.1:$PORT" E2E_SHOTS="${E2E_SHOTS:-e2e/screenshots}" node e2e/eli5.mjs
BASE_URL="http://127.0.0.1:$PORT" E2E_SHOTS="${E2E_SHOTS:-e2e/screenshots}" node e2e/final.mjs
