#!/usr/bin/env bash
# 一条命令验证 Aura-Prism 的唯一核心场景：单元测试 + 启动 + 逐段构图接口 + 浏览器冒烟。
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
    curl -sS -m 20 -o "$TMP/body" -w '%{http_code}' -X "$method" \
      -H 'Content-Type: application/json' --data-binary "$data" "$BASE$path"
  else
    curl -sS -m 20 -o "$TMP/body" -w '%{http_code}' -X "$method" "$BASE$path"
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

section '3/4 逐段构图接口与页面'
expect_http '首页' GET '/' 200 'app.js'
expect_http '前端脚本' GET '/app.js' 200 'renderGraph'
expect_http '前端样式' GET '/app.css' 200 '--accent'
expect_http '/api/health' GET '/api/health' 200 '"ok":true'
expect_http '/api/dev/version' GET '/api/dev/version' 200 '"hash"'
expect_http '内置 8 段示例' GET '/api/focus/example' 200 '像画家一样思考'
expect_http '新建空白理解' POST '/api/focus/new' 200 '"session"' '{"title":"验证"}'
expect_http '逐段构图（第 1 段）' POST '/api/focus/step' 200 '"added_ids"' \
  '{"text":"我们常把创造想象成一道灵光：先有完整答案，再动手实现。但真正的手艺人几乎从不这样工作。画家面对空白画布时，并不知道最后会画出什么，他只是先落下一笔，再根据画面回应下一笔。创造的起点不是答案，而是一次可修改的试探。","n":1,"mode":"offline"}'
ROUND1="$(sed -n 's/.*"round":\([0-9]*\).*/\1/p' "$TMP/body" | head -1)"
[ "$ROUND1" = 1 ] && ok '第 1 段轮次为 1' || bad "第 1 段轮次异常：$ROUND1"
NODES1="$(grep -o '"id":"p1-[a-e]"' "$TMP/body" | wc -l | tr -d ' ')"
[ "$NODES1" -ge 1 ] && [ "$NODES1" -le 2 ] && ok "第 1 段 1–2 个节点（$NODES1）" || bad "第 1 段节点数异常：$NODES1"
grep -q '"drafts":\[' "$TMP/body" && ok '返回本段草稿' || bad '响应缺少 drafts'
grep -q '"main_title"' "$TMP/body" && ok '返回上一段主线信息' || bad '响应缺少 main_title'
grep -q '"core_title"' "$TMP/body" && ok '返回演进中的核心主旨' || bad '响应缺少 core_title'
grep -q '"primary":true' "$TMP/body" && ok '标出主结论节点' || bad '响应缺少 primary 标记'
expect_http '空参数新建' POST '/api/focus/new' 200 '"round":0' '{}'
expect_http '/api/eli5 离线释义' POST '/api/eli5' 200 '"source":"offline"' '{"kind":"term","text":"缓存一致性","paragraph_id":"p1","paragraph":"缓存一致性是指多个副本在读写之后仍然收敛到同一份视图。","depth":1,"mode":"offline"}'
expect_http '/api/eli5 离线预热跳过' POST '/api/eli5/preheat' 200 '"skipped":"offline"' '{"paragraph_id":"p1","paragraph":"缓存一致性是指多个副本在读写之后仍然收敛到同一份视图。","mode":"offline"}'

section '4/4 错误契约'
expect_http '非法 JSON → 400' POST '/api/focus/step' 400 '"E_BAD_JSON"' '{bad json'
expect_http '缺少 text → 400' POST '/api/focus/step' 400 '"E_EMPTY"' '{"n":1}'
expect_http '缺少 n → 400' POST '/api/focus/step' 400 '"E_BAD_JSON"' '{"text":"缓存会过期。"}'
expect_http 'n 非法 → 400' POST '/api/focus/step' 400 '"E_BAD_JSON"' '{"text":"缓存会过期。","n":0}'
expect_http '过短 → 400' POST '/api/focus/step' 400 '"E_TOO_SHORT"' '{"text":"太短","n":1}'

if command -v node >/dev/null 2>&1 && [ -f "$ROOT/e2e/smoke.mjs" ]; then
  if (cd "$ROOT/e2e" && node -e "require('playwright')" >/dev/null 2>&1); then
    if (cd "$ROOT" && BASE_URL="$BASE" node e2e/smoke.mjs >"$TMP/e2e.log" 2>&1); then
      ok '浏览器冒烟'
      grep '^E2E:' "$TMP/e2e.log" || true
    else
      bad '浏览器冒烟'
      tail -50 "$TMP/e2e.log"
    fi
    if (cd "$ROOT" && BASE_URL="$BASE" E2E_SHOTS="$ROOT/e2e/screenshots" node e2e/pdf.mjs >"$TMP/pdf.log" 2>&1); then
      ok 'PDF 浏览器验收'
      grep '^PDF E2E:' "$TMP/pdf.log" || true
    else
      bad 'PDF 浏览器验收'
      tail -50 "$TMP/pdf.log"
    fi
    if (cd "$ROOT" && BASE_URL="$BASE" E2E_SHOTS="$ROOT/e2e/screenshots" node e2e/eli5.mjs >"$TMP/eli5.log" 2>&1); then
      ok '小白解析浏览器验收'
      grep '^ELI5 E2E:' "$TMP/eli5.log" || true
    else
      bad '小白解析浏览器验收'
      tail -50 "$TMP/eli5.log"
    fi
    if (cd "$ROOT" && BASE_URL="$BASE" E2E_SHOTS="$ROOT/e2e/screenshots" node e2e/final.mjs >"$TMP/final.log" 2>&1); then
      ok '30 页闭环与刷新恢复验收'
      grep '^FINAL E2E:' "$TMP/final.log" || true
    else
      bad '30 页闭环与刷新恢复验收'
      tail -50 "$TMP/final.log"
    fi
  else
    skip '浏览器冒烟（e2e 依赖未安装：cd e2e && npm install）'
  fi
else
  skip '浏览器冒烟（e2e/smoke.mjs 或 Node 不可用）'
fi

printf '\n结果：%d 通过，%d 失败，%d 跳过\n' "$PASS" "$FAIL" "$SKIP"
[ "$FAIL" -eq 0 ]
