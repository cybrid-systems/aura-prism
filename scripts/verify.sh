#!/usr/bin/env bash
# 一条命令验证 Aura-Prism：单元测试 + 启动 + HTTP 冒烟 +（可用时）浏览器冒烟。
# 任一步失败以非零状态退出；跳过的步骤会明确打印，不伪装成通过。
set -uo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
AURA_BIN="${AURA:-aura}"
PASS=0
FAIL=0
SKIP=0
TMP="$(mktemp -d)"
LOG="$TMP/server.log"
SERVER_PID=""

cleanup() {
  if [ -n "$SERVER_PID" ] && kill -0 "$SERVER_PID" 2>/dev/null; then
    kill "$SERVER_PID" 2>/dev/null || true
    wait "$SERVER_PID" 2>/dev/null || true
  fi
  rm -rf "$TMP"
}
trap cleanup EXIT

ok()   { PASS=$((PASS+1)); printf '  \033[32m✓\033[0m %s\n' "$1"; }
bad()  { FAIL=$((FAIL+1)); printf '  \033[31m✗\033[0m %s\n' "$1"; }
skip() { SKIP=$((SKIP+1)); printf '  \033[33m–\033[0m %s（已跳过）\n' "$1"; }
section() { printf '\n%s\n' "$1"; }

free_port() {
  local p
  for p in $(seq 8787 8820); do
    if ! (exec 3<>"/dev/tcp/127.0.0.1/$p") 2>/dev/null; then
      echo "$p"
      return 0
    fi
  done
  echo 8799
}

http_status() {
  local method="$1" path="$2" data="${3:-}"
  if [ -n "$data" ]; then
    curl -sS -m 15 -o "$TMP/body" -w '%{http_code}' -X "$method" \
      -H 'Content-Type: application/json' --data-binary "$data" "$BASE$path"
  else
    curl -sS -m 15 -o "$TMP/body" -w '%{http_code}' -X "$method" "$BASE$path"
  fi
}

expect_http() {
  local name="$1" method="$2" path="$3" want="$4" needle="${5:-}" data="${6:-}"
  local code
  code="$(http_status "$method" "$path" "$data")"
  if [ "$code" != "$want" ]; then
    bad "$name（期望 HTTP $want，实际 $code）"
    return 1
  fi
  if [ -n "$needle" ] && ! grep -q -- "$needle" "$TMP/body"; then
    bad "$name（响应缺少 $needle）"
    return 1
  fi
  ok "$name"
}

section '1/4 单元测试'
if "$AURA_BIN" test 2>&1 | tee "$TMP/test.log" | tail -20; then
  if grep -q '0 failed' "$TMP/test.log"; then ok 'aura test'; else bad 'aura test 有失败用例'; fi
else
  bad 'aura test 执行失败'
fi

section '2/4 启动服务'
PORT="$(free_port)"
BASE="http://127.0.0.1:$PORT"
printf '  端口 %s\n' "$PORT"
PRISM_WORKSPACE="$TMP/workspace" PORT="$PORT" HOST=127.0.0.1 "$AURA_BIN" run --grant network >"$LOG" 2>&1 &
SERVER_PID=$!
READY=0
for _ in $(seq 1 100); do
  if curl -fsS -m 1 "$BASE/api/health" >/dev/null 2>&1; then READY=1; break; fi
  if ! kill -0 "$SERVER_PID" 2>/dev/null; then break; fi
  sleep 0.2
done
if [ "$READY" = 1 ]; then
  ok "服务已启动 $BASE"
else
  bad '服务未能启动'
  sed -n '1,20p' "$LOG"
  printf '\n结果：%d 通过，%d 失败，%d 跳过\n' "$PASS" "$FAIL" "$SKIP"
  exit 1
fi

section '3/4 接口与页面冒烟'
expect_http '首页' GET '/' 200 'app.js'
expect_http '前端脚本' GET '/app.js' 200 'viewArguments'
expect_http '前端样式' GET '/app.css' 200 '--accent'
expect_http '/api/health' GET '/api/health' 200 '"ok":true'
expect_http '/api/dev/version' GET '/api/dev/version' 200 '"hash"'
expect_http '/api/samples' GET '/api/samples' 200 'paper-attention'
expect_http '/api/doc/<id>' GET '/api/doc/cache-consistency' 200 '"gate"'
expect_http '布局推荐字段' GET '/api/doc/cache-consistency' 200 '"recommended_view"'
expect_http '时间线推荐' POST '/api/compile' 200 '"recommended_view":"timeline"' \
  '{"text":"首先，团队只做单体应用。\n\n随后流量增长，边界开始稳定。\n\n最终团队按业务边界拆出服务。\n\n因此拆分时机比拆分本身更重要。","mode":"offline"}'
expect_http '论文样例结构' GET '/api/doc/paper-attention' 200 '"limitation"'
expect_http '/api/paper' POST '/api/paper' 200 '"results"' '{"doc":"paper-attention"}'
expect_http '/api/explain 原文依据' POST '/api/explain' 200 '"grounded"' \
  '{"doc":"cache-consistency","target":{"kind":"node","id":"ca-default"},"question":"evidence"}'
expect_http '/api/explain 撤回推演' POST '/api/explain' 200 '"propagation"' \
  '{"doc":"cache-consistency","target":{"kind":"node","id":"fast-fill"},"question":"withdraw"}'
expect_http '/api/read/open' POST '/api/read/open' 200 '"explain"' \
  '{"title":"验证伴读","text":"缓存会过期。\n\n例如实验显示 70% 的事故来自回归。\n\n因此需要监控与 TTL。"}'
READ_SID="$(sed -n 's/.*"session":"\([^"]*\)".*/\1/p' "$TMP/body" | head -1)"
if [ -n "$READ_SID" ]; then
  expect_http '/api/read/step' POST '/api/read/step' 200 '"explain"' \
    "{\"session\":\"$READ_SID\",\"para\":2}"
  expect_http '/api/read/snapshot' POST '/api/read/snapshot' 200 '"ok":true' \
    "{\"session\":\"$READ_SID\",\"para\":1}"
else
  bad '伴读会话 ID 缺失'
fi
expect_http '/api/session' POST '/api/session' 200 '"session"' '{"title":"验证对话"}'
CHAT_SID="$(sed -n 's/.*"session":"\([^"]*\)".*/\1/p' "$TMP/body" | head -1)"
if [ -n "$CHAT_SID" ]; then
  expect_http '/api/session/append 1' POST '/api/session/append' 200 '"explain"' \
    "{\"id\":\"$CHAT_SID\",\"text\":\"我认为应该先测量再优化，缓存也一样。\"}"
  expect_http '/api/session/append 2' POST '/api/session/append' 200 '"added_nodes"' \
    "{\"id\":\"$CHAT_SID\",\"text\":\"例如某团队发现 70% 的事故来自回归，因此测试很重要。\"}"
  expect_http '/api/session/undo' POST '/api/session/undo' 200 '"turn"' "{\"id\":\"$CHAT_SID\"}"
  expect_http '/api/session/get' POST '/api/session/get' 200 '"turns"' "{\"id\":\"$CHAT_SID\"}"
  expect_http '/api/session/list' POST '/api/session/list' 200 '"sessions"' '{}'
else
  bad '对话会话 ID 缺失'
fi
expect_http 'PDF.js 静态资源' GET '/vendor/pdfjs/pdf.min.mjs' 200 'GlobalWorkerOptions'
expect_http '/api/upload（md）' POST '/api/upload' 200 '"outline"' \
  '{"filename":"verify.md","format":"md","content":"# 验证\n\n我认为应该先测量。\n\n例如 70% 的事故来自回归。\n\n因此核心路径需要测试。"}'
expect_http '/api/upload（html 实体）' POST '/api/upload' 200 '"缓存&一致性"' \
  '{"filename":"verify.html","content":"<h1>验证</h1><p>缓存&amp;一致性。</p><p>例如 40% 的事故来自陈旧读。</p>"}'
expect_http '/api/upload（PDF 分页）' POST '/api/upload' 200 '"page":2' \
  '{"filename":"verify.pdf","format":"pdf-text","pages":[{"page":1,"text":"摘要\n\n本文研究缓存一致性。"},{"page":2,"text":"实验显示命中率达到 92.4%。"}]}'
expect_http '/api/compile（离线）' POST '/api/compile' 200 '"edsl"' \
  '{"text":"缓存会过期。\n\n因此需要 TTL。\n\n例如实验显示陈旧读降到 0.05%。","title":"验证样例","mode":"offline"}'
expect_http '/api/propagate' POST '/api/propagate' 200 '"affected"' \
  '{"doc":"cache-consistency","disabled":["fast-fill"]}'
expect_http '/api/diff' POST '/api/diff' 200 '"summary"' \
  '{"a":"monolith-first","b":"services-first"}'
expect_http '版本差异' POST '/api/diff' 200 '"version"' \
  '{"a":"monolith-first","b":"services-first","kind":"version"}'
expect_http '工作区保存' POST '/api/workspace/save' 200 '"ok":true' \
  '{"kind":"doc","id":"verify-ws","snapshot":{"title":"验证快照","text":"缓存会过期。","scene":"read"}}'
expect_http '工作区列表' POST '/api/workspace/list' 200 '"verify-ws"' '{"kind":"doc"}'
expect_http '工作区读取' POST '/api/workspace/get' 200 '"验证快照"' '{"kind":"doc","id":"verify-ws"}'
expect_http '导出 Markdown' POST '/api/export' 200 '"mime":"text/markdown' '{"doc":"cache-consistency","format":"markdown"}'
expect_http '工作区删除' POST '/api/workspace/delete' 200 '"ok":true' '{"kind":"doc","id":"verify-ws"}'
expect_http '/api/gate' POST '/api/gate' 200 '"gate"' \
  '{"edsl":"(doc t (title \"T\") (claim k \"缓存会过期\" thesis (src p1 \"缓存会过期\")))","text":"缓存会过期。"}'
expect_http '/api/model' POST '/api/model' 200 '"results"' \
  '{"doc":"cache-consistency","model":"stale","values":{"ttl":60,"dd":1}}'

section '4/4 错误契约'
expect_http '非法 JSON → 400' POST '/api/compile' 400 '"E_BAD_JSON"' '{bad json'
expect_http '缺少 text → 400' POST '/api/compile' 400 '"E_EMPTY"' '{}'
expect_http '未知文档 → 404' GET '/api/doc?id=missing' 404 '"E_NOT_FOUND"'
expect_http '不支持格式 → 400' POST '/api/upload' 400 '"E_UNSUPPORTED"' \
  '{"filename":"a.docx","format":"docx","content":"x"}'
expect_http 'PDF 无文字层 → 422' POST '/api/upload' 422 '"E_NO_TEXT_LAYER"' \
  '{"filename":"scan.pdf","format":"pdf-text","pages":[{"page":1,"text":""}]}'
expect_http '伴读会话不存在 → 404' POST '/api/read/step' 404 '"E_NOT_FOUND"' \
  '{"session":"nope","para":1}'
expect_http '对话会话不存在 → 404' POST '/api/session/append' 404 '"E_NOT_FOUND"' \
  '{"id":"nope","text":"x"}'
expect_http '短引文 → 200 + 核对失败' POST '/api/gate' 200 '"ok":false' \
  '{"edsl":"(doc t (claim k \"x\" thesis (src p1 \"缓存永不过期\")))","text":"缓存会过期。"}'

if command -v node >/dev/null 2>&1 && [ -f "$ROOT/e2e/smoke.mjs" ]; then
  if (cd "$ROOT/e2e" && node -e "require('playwright')" >/dev/null 2>&1); then
    if (cd "$ROOT" && BASE_URL="$BASE" node e2e/smoke.mjs >"$TMP/e2e.log" 2>&1); then
      ok '浏览器冒烟'
      grep '^E2E:' "$TMP/e2e.log" || true
    else
      bad '浏览器冒烟'
      tail -40 "$TMP/e2e.log"
    fi
  else
    skip '浏览器冒烟（e2e 依赖未安装：cd e2e && npm install）'
  fi
else
  skip '浏览器冒烟（e2e/smoke.mjs 或 Node 不可用）'
fi

printf '\n结果：%d 通过，%d 失败，%d 跳过\n' "$PASS" "$FAIL" "$SKIP"
[ "$FAIL" -eq 0 ]
