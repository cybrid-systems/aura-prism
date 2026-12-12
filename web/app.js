/* Aura-Prism · 逐段读懂一篇文章：零构建前端，只做一件事。 */
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const safeJSON = (o) => JSON.stringify(o).replace(/\\(.)/g, (m, c) => (c === '"' ? '\\u0022' : m));

const EMPTY_STATE = () => ({
  round: 0, title: '逐段理解', nodes: [], relations: [], clusters: [], paragraphs: [],
  added_ids: [], added_relations: [], explain: '', relation_label: '', mode: 'offline', edsl: '',
  core_title: '', core_question: '', note: '', main_id: '', main_title: '', summary: '',
});

const S = {
  paragraphs: [], round: 0, title: '逐段理解', states: new Map(), viewing: null,
  focusPara: 0, selected: null, scrollPara: false, fitPending: false,
  layout: null, pos: { x: 0, y: 0, scale: 1 }, autoFit: true,
  busy: false, demo: null, example: null, debug: false,
  logs: [], lastError: null, theme: localStorage.getItem('prism-theme') || 'auto',
  drag: null, moved: false, toast: null, toastTimer: null,
};

/* ── 网络与日志 ─────────────────────────────────────────── */
async function api(path, body) {
  const method = body === undefined ? 'GET' : 'POST';
  const t0 = performance.now();
  const entry = { method, path, status: 0, ms: 0, error: null };
  try {
    const res = await fetch(path, body === undefined ? { method } : {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: safeJSON(body),
    });
    entry.status = res.status;
    const text = await res.text();
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch { throw Object.assign(new Error('服务端返回了无法解析的内容。'), { code: 'E_BAD_RESPONSE' }); }
    if (!res.ok || data.ok === false || data.error) {
      const e = data.error && typeof data.error === 'object' ? data.error : {};
      entry.error = e.code || 'E_HTTP';
      throw Object.assign(new Error(e.message || `请求失败（${res.status}）`), { code: entry.error, hint: e.hint || '' });
    }
    return data;
  } catch (e) {
    if (!entry.error) entry.error = e.code || 'E_NETWORK';
    throw e;
  } finally {
    entry.ms = Math.round(performance.now() - t0);
    S.logs.unshift(entry);
    if (S.logs.length > 24) S.logs.pop();
    if (S.debug) renderDebug();
  }
}
function setToast(msg) {
  S.toast = msg;
  clearTimeout(S.toastTimer);
  S.toastTimer = setTimeout(() => { S.toast = null; renderToast(); }, 3200);
  renderToast();
}
function renderToast() {
  const o = $('#overlays');
  if (!o) return;
  o.innerHTML = S.toast ? `<div class="toast">${esc(S.toast)}</div>` : '';
}

/* ── 骨架 ───────────────────────────────────────────────── */
function shell() {
  $('#app').innerHTML = `
  <div class="app">
    <header class="masthead">
      <div class="brand">Aura·<b>Prism</b></div>
      <div class="mast-title" id="docTitle">逐段读懂一篇文章</div>
      <div class="mast-actions">
        <button class="icon-btn" data-act="theme" title="切换主题" aria-label="切换主题">◐</button>
      </div>
    </header>
    <main class="workspace">
      <section class="flow-pane" aria-label="文章流">
        <div class="pane-head"><b>文章</b><span>逐段贴入</span><span class="grow"></span><span id="flowCount">0 段</span></div>
        <div class="flow-scroll" id="flowScroll"></div>
        <div class="composer">
          <div class="composer-box">
            <textarea id="composerInput" rows="2" placeholder="贴入下一段原文……"></textarea>
            <div class="composer-row">
              <button class="btn primary" id="appendBtn" data-act="append">加入理解</button>
              <button class="btn ghost" id="undoBtn" data-act="undo">撤回上一段</button>
              <button class="btn ghost" id="resetBtn" data-act="reset">清空重开</button>
              <span class="kbd-hint"><kbd>⌘</kbd><kbd>↵</kbd></span>
            </div>
          </div>
          <div class="flow-foot-hint"><button class="btn tiny" id="exampleBtn" data-act="example">试用示例 · 8 段长随笔</button></div>
        </div>
      </section>
      <section class="graph-pane" aria-label="理解图">
        <div class="graph-toolbar">
          <span class="label">阅读图</span><span class="count" id="graphCount"></span>
          <div class="graph-tools">
            <button class="btn tiny" data-act="fit">居中适配</button>
            <span class="zoom-label" id="zoomLabel">100%</span>
          </div>
        </div>
        <div class="core-card" id="coreCard">
          <div class="core-kicker" id="coreKicker">核心主旨</div>
          <div class="core-title" id="coreTitle">贴入第一段，这里会提炼全篇在回答什么。</div>
          <div class="core-sub" id="coreSub"></div>
          <div class="core-foot"><span id="coreMeta"></span><span id="modeNote"></span></div>
        </div>
        <div class="graph-viewport" id="graphViewport">
          <div class="graph-stage" id="graphStage"></div>
          <div class="graph-empty" id="graphEmpty">
            <div class="box">
              <b>一条主线会一段一段长出来</b>
              <p>每段最多提炼一条主结论和一条支撑，按编号从上往下读。<br>点节点回看原文，点左侧 #段号 回放当时的图。</p>
            </div>
          </div>
          <div class="quote-tip" id="quoteTip"></div>
          <div class="ghost-note">从上往下读 · 拖动平移 · 滚轮缩放</div>
        </div>
        <div class="advance-bar" id="advanceBar"><span class="txt">贴入第一段，理解图会从这里开始生长。</span></div>
      </section>
    </main>
    <aside class="debug-drawer" id="debugDrawer" aria-label="调试信息">
      <div class="debug-head"><h2>调试 · ⌘I</h2><span class="grow"></span><button class="icon-btn" data-act="debug">×</button></div>
      <div class="debug-body" id="debugBody"></div>
    </aside>
  </div>`;
  bindStatic();
  render();
}

/* ── 状态读取 ───────────────────────────────────────────── */
function stateAt(k) { return S.states.get(k) || EMPTY_STATE(); }
function currentState() { return stateAt(S.round); }
function viewState() { return stateAt(S.viewing == null ? S.round : S.viewing); }
function nodeById(id, st = viewState()) { return (st.nodes || []).find((n) => n.id === id) || null; }
function paraRound(pid) {
  const m = /^p(\d+)$/.exec(String(pid || ''));
  return m ? Number(m[1]) : 0;
}
function setBusy(v) { S.busy = v; renderControls(); }

/* ── 左栏：文章流 ───────────────────────────────────────── */
function paraHTML(text, quote) {
  if (!quote) return esc(text);
  const i = text.indexOf(quote);
  if (i < 0) return esc(text);
  return `${esc(text.slice(0, i))}<mark>${esc(text.slice(i, i + quote.length))}</mark>${esc(text.slice(i + quote.length))}`;
}
function renderFlow() {
  const box = $('#flowScroll');
  if (!box) return;
  const ps = currentState().paragraphs || [];
  const node = S.selected ? nodeById(S.selected) : null;
  const qPara = node && node.src ? node.src.para : null;
  const quote = node && node.src ? node.src.quote : '';
  $('#flowCount').textContent = `${ps.length} 段`;
  if (!ps.length) {
    box.innerHTML = `<div class="flow-empty"><b>从一段开始。</b>把文章的第一段贴在下面。理解图只保留这一段真正的骨架：核心主张、类比、例证与转折，不抄整句原文。</div>`;
  } else {
    box.innerHTML = ps.map((p, i) => {
      const n = i + 1;
      const cls = ['para-item'];
      if (S.focusPara === n) cls.push('focus');
      if (S.viewing != null && n > S.viewing) cls.push('future');
      if (S.viewing == null && n === S.round) cls.push('live');
      const isQuote = qPara === p.id;
      return `<button class="${cls.join(' ')}" data-act="para" data-round="${n}">
        <span class="num">#${n}</span>
        <span class="body">${isQuote ? paraHTML(p.text || '', quote) : esc(p.text || '')}</span>
      </button>`;
    }).join('');
  }
  if (S.scrollPara) {
    S.scrollPara = false;
    const el = box.querySelector('.para-item.focus');
    if (el) requestAnimationFrame(() => el.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  }
}

/* ── 右栏：图布局与绘制 ─────────────────────────────────── */
const GEO = { PADX: 26, PADY: 22, SPINE_X: 70, CARD_X: 112, CARD_W: 476, SUP_W: 224, SUP_GAP: 52, ROW_GAP: 26 };
const ROLE_LABEL = {
  core: '开篇', analogy: '类比', evidence: '例证', turn: '转折',
  premise: '前提', conclusion: '结论', develop: '推进', question: '提问',
};
function wrapChars(text, max) {
  const chars = [...String(text || '').trim()];
  if (!chars.length) return [''];
  const close = '，。；：！？、”’）》】';
  const open = '“‘（《【';
  const lines = [];
  let i = 0;
  while (i < chars.length) {
    let cut = Math.min(chars.length, i + max);
    if (cut < chars.length) {
      while (cut > i + 2 && close.includes(chars[cut])) cut++;
      if (cut > i + 2 && open.includes(chars[cut - 1])) cut--;
    }
    lines.push(chars.slice(i, cut).join(''));
    i = cut;
  }
  return lines;
}
function roleLabel(n) { return ROLE_LABEL[n.role] || '推进'; }
function relLabelOf(n) {
  const map = { turn: '但转折在于', conclusion: '因此推出', analogy: '换成类比', evidence: '举例说明', premise: '前提是', question: '提出问题', develop: '接着推进' };
  return map[n.role] || '接着推进';
}
function layoutGraph(st) {
  const nodes = st.nodes || [];
  const rounds = [...new Set(nodes.map((n) => Number(n.round) || 1))].sort((a, b) => a - b);
  const positions = new Map();
  const rows = [];
  let y = GEO.PADY;
  rounds.forEach((r) => {
    const list = nodes.filter((n) => (Number(n.round) || 1) === r);
    const primary = list.find((n) => n.primary) || list[0];
    const supports = list.filter((n) => n !== primary);
    const pLines = wrapChars(primary.title, 25);
    const pH = Math.max(64, 38 + pLines.length * 22 + 6);
    const p = { x: GEO.CARD_X, y, w: GEO.CARD_W, h: pH, lines: pLines, node: primary };
    positions.set(primary.id, p);
    let sy = y;
    const sBoxes = [];
    supports.forEach((s) => {
      const lines = wrapChars(s.title, 16);
      const h = Math.max(48, 31 + lines.length * 18 + 6);
      const box = { x: GEO.CARD_X + GEO.CARD_W + GEO.SUP_GAP, y: sy, w: GEO.SUP_W, h, lines, node: s };
      positions.set(s.id, box);
      sBoxes.push(box);
      sy += h + 10;
    });
    const rowH = Math.max(pH, sBoxes.length ? sy - 10 - y : 0);
    rows.push({ round: r, primary, p, supports: sBoxes, y, h: rowH });
    y += rowH + GEO.ROW_GAP;
  });
  const last = rows[rows.length - 1];
  const width = GEO.CARD_X + GEO.CARD_W + GEO.SUP_GAP + GEO.SUP_W + GEO.PADX;
  const height = (last ? last.y + last.h : 180) + GEO.PADY;
  return { positions, rows, width, height, nodes };
}
function markerDefs() {
  return `<defs>
    <marker id="ar" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0L10,5L0,10z" fill="var(--border-strong)"/></marker>
    <marker id="ar-hot" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0L10,5L0,10z" fill="var(--accent)"/></marker>
  </defs>`;
}
function supportPath(a, b) {
  const x1 = a.x + a.w, y1 = a.y + a.h / 2, x2 = b.x, y2 = b.y + b.h / 2;
  const bend = Math.max(16, (x2 - x1) * 0.55);
  return { d: `M${x1},${y1} C${x1 + bend},${y1} ${x2 - bend},${y2} ${x2},${y2}`, x: (x1 + x2) / 2, y: Math.min(y1, y2) - 10 };
}
function nodeGroup(n, box, primary) {
  const lines = box.lines;
  const fresh = new Set((viewState().added_ids || []).map(String)).has(String(n.id)) ? 'is-new' : '';
  const sel = S.selected === n.id ? 'is-sel' : '';
  const quote = n.src ? n.src.quote || '' : '';
  const titleLines = lines.map((l, i) => `<tspan x="${primary ? 20 : 14}" dy="${i ? (primary ? 22 : 18) : 0}">${esc(l)}</tspan>`).join('');
  if (primary) {
    return `<g class="node spine-node role-${esc(n.role || 'develop')} ${sel} ${fresh}" data-node-id="${esc(n.id)}" transform="translate(${box.x},${box.y})">
      <rect class="node-bg" width="${box.w}" height="${box.h}" rx="11"/>
      <rect class="node-side" x="0" y="0" width="3.5" height="${box.h}" rx="1.7"/>
      <text class="node-kicker" x="20" y="19">第 ${n.round} 段 · ${esc(roleLabel(n))}</text>
      <text class="node-title" x="20" y="38">${titleLines}</text>
      ${fresh ? `<circle class="new-dot" cx="${box.w - 13}" cy="13" r="2.8"/>` : ''}
      <title>${esc(n.title)}${quote ? '\n「' + esc(quote) + '」' : ''}</title>
    </g>`;
  }
  return `<g class="node support-node role-${esc(n.role || 'develop')} ${sel} ${fresh}" data-node-id="${esc(n.id)}" transform="translate(${box.x},${box.y})">
    <rect class="node-bg" width="${box.w}" height="${box.h}" rx="9"/>
    <text class="node-kicker" x="14" y="16">${esc(roleLabel(n))}</text>
    <text class="node-title" x="14" y="32">${titleLines}</text>
    ${fresh ? `<circle class="new-dot" cx="${box.w - 11}" cy="10" r="2.4"/>` : ''}
    <title>${esc(n.title)}${quote ? '\n「' + esc(quote) + '」' : ''}</title>
  </g>`;
}
function renderGraph() {
  const st = viewState();
  const stage = $('#graphStage');
  const empty = $('#graphEmpty');
  const nodes = st.nodes || [];
  const rels = st.relations || [];
  const newRels = new Set((st.added_relations || []).map((r) => `${r.from}>${r.to}`));
  const primaries = nodes.filter((n) => n.primary).length || 0;
  $('#graphCount').textContent = nodes.length ? `${primaries} 条主结论 · ${nodes.length} 个节点` : '';
  if (!nodes.length) {
    stage.innerHTML = '';
    empty.style.display = 'grid';
    S.layout = null;
    S.selected = null;
    hideQuote();
    return;
  }
  empty.style.display = 'none';
  if (S.selected && !nodes.some((n) => n.id === S.selected)) S.selected = null;
  S.layout = layoutGraph(st);
  const { positions, rows, width, height } = S.layout;
  const parts = [markerDefs()];
  const relBetween = (from, to) => rels.find((r) => String(r.from) === String(from) && String(r.to) === String(to));
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const cy = row.p.y + 19;
    parts.push(`<line class="spine-link" x1="${GEO.SPINE_X + 10}" y1="${cy}" x2="${row.p.x}" y2="${cy}"/>`);
    if (i > 0) {
      const prev = rows[i - 1];
      const py = prev.p.y + 19;
      const rel = relBetween(prev.primary.id, row.primary.id);
      const hot = rel && newRels.has(`${rel.from}>${rel.to}`);
      parts.push(`<path class="spine-edge ${hot ? 'is-new' : ''}" d="M${GEO.SPINE_X},${py + 10} L${GEO.SPINE_X},${cy - 10}" marker-end="url(#${hot ? 'ar-hot' : 'ar'})"/>`);
      const label = (rel && rel.label) || relLabelOf(row.primary);
      const gapTop = prev.p.y + prev.p.h, gapBottom = row.p.y;
      parts.push(`<text class="spine-label ${hot ? 'on-new' : ''}" x="${GEO.SPINE_X + 14}" y="${gapTop + Math.max(12, (gapBottom - gapTop) / 2 + 3)}">${esc(label)}</text>`);
    }
    parts.push(`<circle class="spine-dot" cx="${GEO.SPINE_X}" cy="${cy}" r="10"/>`);
    parts.push(`<text class="spine-num" x="${GEO.SPINE_X}" y="${cy + 3.5}">${row.round}</text>`);
    for (const sbox of row.supports) {
      const rel = relBetween(sbox.node.id, row.primary.id);
      const hot = rel && newRels.has(`${rel.from}>${rel.to}`);
      const sp = supportPath(row.p, sbox);
      parts.push(`<path class="support-edge ${hot ? 'is-new' : ''}" d="${sp.d}" marker-end="url(#${hot ? 'ar-hot' : 'ar'})"/>`);
      const slabel = (rel && rel.label) || '补充';
      parts.push(`<text class="support-label ${hot ? 'on-new' : ''}" x="${sp.x}" y="${sp.y}">${esc(slabel)}</text>`);
    }
  }
  for (const row of rows) {
    parts.push(nodeGroup(row.primary, row.p, true));
    for (const sbox of row.supports) parts.push(nodeGroup(sbox.node, sbox, false));
  }
  stage.innerHTML = `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" aria-label="阅读叙事图">${parts.join('')}</svg>`;
  applyTransform(false);
  if (S.fitPending) {
    S.fitPending = false;
    requestAnimationFrame(() => fit(true));
  }
}
function renderCore() {
  const st = viewState();
  const kicker = $('#coreKicker'), title = $('#coreTitle'), sub = $('#coreSub');
  const meta = $('#coreMeta'), note = $('#modeNote');
  if (!kicker || !title) return;
  const nodes = st.nodes || [];
  const primary = nodes.find((n) => n.primary) || nodes[0];
  kicker.textContent = S.viewing != null ? '回看 · 核心主旨' : '核心主旨';
  title.textContent = (st.core_title && String(st.core_title).trim()) || (primary ? primary.title : '贴入第一段，这里会提炼全篇在回答什么。');
  const q = st.core_question && String(st.core_question).trim();
  sub.textContent = nodes.length ? (q ? `作者在回答：${q}` : '顺着编号从上往下读，就是全文脉络。') : '';
  meta.textContent = nodes.length ? `${nodes.filter((n) => n.primary).length || 1} 条主结论 · 读到第 ${st.round} 段` : '';
  if (!note) return;
  const mode = st.mode || 'offline';
  if (mode === 'llm') note.textContent = 'DeepSeek Flash · 深度语义构图';
  else if (st.note && String(st.note).includes('失败')) note.textContent = st.note;
  else note.textContent = '离线基础模式 · 配置 DEEPSEEK_API_KEY 可开启深度语义构图';
}
function applyTransform(animate) {
  const stage = $('#graphStage');
  if (!stage) return;
  stage.style.transition = animate ? 'transform .4s cubic-bezier(.2,.7,.2,1)' : 'none';
  stage.style.transform = `translate(${S.pos.x}px,${S.pos.y}px) scale(${S.pos.scale})`;
  const z = $('#zoomLabel');
  if (z) z.textContent = `${Math.round(S.pos.scale * 100)}%`;
}
function fit(animate = true) {
  const vp = $('#graphViewport');
  if (!vp || !S.layout) return;
  const vw = vp.clientWidth || 1, vh = vp.clientHeight || 1;
  const rowCount = (S.layout.rows || []).length;
  const maxScale = rowCount <= 2 ? 1.22 : rowCount <= 4 ? 1.06 : 0.98;
  const scale = clamp(Math.min((vw - 36) / S.layout.width, (vh - 26) / S.layout.height), 0.42, maxScale);
  S.pos.scale = scale;
  S.pos.x = (vw - S.layout.width * scale) / 2;
  S.pos.y = S.layout.height * scale <= vh - 30 ? 18 : 0;
  applyTransform(animate);
}
function hideQuote() {
  const tip = $('#quoteTip');
  if (tip) tip.classList.remove('on');
}
function positionQuote() {
  const tip = $('#quoteTip');
  const vp = $('#graphViewport');
  const node = S.selected ? nodeById(S.selected) : null;
  if (!tip || !vp || !node || !node.src || !S.layout) { hideQuote(); return; }
  const p = S.layout.positions.get(node.id);
  if (!p) { hideQuote(); return; }
  const n = paraRound(node.src.para);
  tip.innerHTML = `<div class="qmeta">原文 · 第 ${n} 段</div>${esc(node.src.quote || '')}`;
  tip.classList.add('on');
  const x = S.pos.x + (p.x + p.w) * S.pos.scale + 10;
  const y = S.pos.y + (p.y + p.h / 2) * S.pos.scale;
  const tw = tip.offsetWidth || 220, th = tip.offsetHeight || 60;
  tip.style.left = `${clamp(x, 10, Math.max(10, vp.clientWidth - tw - 10))}px`;
  tip.style.top = `${clamp(y - th / 2, 10, Math.max(10, vp.clientHeight - th - 10))}px`;
}

/* ── 中部：本段推进 ─────────────────────────────────────── */
function renderAdvance() {
  const bar = $('#advanceBar');
  if (!bar) return;
  const st = viewState();
  if (!st.round) {
    bar.innerHTML = `<span class="txt">贴入第一段，理解图会从这里开始生长。</span>`;
    return;
  }
  const hist = S.viewing != null;
  let label = st.relation_label || '';
  let text = st.explain || '这一段已并入理解图。';
  const m = /^第 \d+ 段(?: · ([^：]+))?：([\s\S]+)$/.exec(text);
  if (m) { if (m[1]) label = m[1]; text = m[2]; }
  const prefix = hist ? `回看 · 第${st.round}段` : st.round === 1 ? '开篇' : `第${st.round}段`;
  const tag = label && label !== '开篇' ? `${prefix} · ${label}` : prefix;
  bar.innerHTML = `<span class="tag ${hist ? 'hist' : ''}">${esc(tag)}</span><span class="txt">${esc(text)}</span>`;
}

/* ── 控制 / 调试 ───────────────────────────────────────── */
function renderControls() {
  const append = $('#appendBtn'), undo = $('#undoBtn'), reset = $('#resetBtn'), ex = $('#exampleBtn');
  if (!append) return;
  append.disabled = S.busy || !!S.demo;
  append.textContent = S.busy && !S.demo ? '正在理解…' : '加入理解';
  undo.disabled = S.busy || !!S.demo || S.round === 0;
  reset.disabled = S.busy || !!S.demo || S.round === 0;
  ex.disabled = S.busy || !!S.demo;
  ex.textContent = S.demo ? `演示中 ${S.demo.i} / ${S.demo.total}…` : '试用示例 · 8 段长随笔';
}
function renderDebug() {
  const b = $('#debugBody');
  if (!b) return;
  const st = viewState();
  const logs = S.logs.slice(0, 12).map((l) => `<div class="log-line"><b>${esc(l.method)} ${esc(l.path)}</b><span class="${l.error ? 'bad' : ''}">${l.status || '—'} · ${l.ms}ms${l.error ? ' · ' + esc(l.error) : ''}</span></div>`).join('') || '<div>还没有请求。</div>';
  b.innerHTML = `
    <h3>构建</h3>
    <div>stateless step · paragraphs: ${S.paragraphs.length}<br>round: ${S.round} · viewing: ${S.viewing == null ? 'live' : S.viewing}<br>nodes: ${(st.nodes || []).length} · relations: ${(st.relations || []).length} · mode: ${esc(st.mode || '—')}<br>core: ${esc(st.core_title || '—')}<br>question: ${esc(st.core_question || '—')}${st.note ? '<br>note: ' + esc(st.note) : ''}</div>
    <h3>最近请求</h3><div>${logs}</div>
    <h3>本段 EDSL</h3><pre>${esc(st.edsl || '（尚无）')}</pre>`;
}
function render() {
  document.documentElement.dataset.theme = S.theme === 'auto' ? '' : S.theme;
  renderFlow();
  renderGraph();
  renderCore();
  renderAdvance();
  renderControls();
  renderDebug();
  if (S.selected) requestAnimationFrame(positionQuote);
}

/* ── 交互：追加 / 撤回 / 重置 / 示例 ───────────────────── */
async function appendText(text, opts = {}) {
  const value = String(text || '').trim();
  if (!value || S.busy) return false;
  setBusy(true);
  try {
    const prev = currentState();
    const n = S.round + 1;
    const r = await api('/api/focus/step', {
      text: value, n, prev_main_id: prev.main_id || '', prev_main_title: prev.main_title || '',
      clusters: prev.clusters || [], summary: prev.summary || '', mode: 'auto',
    });
    const paragraph = r.paragraph || { id: `p${n}`, n, text: value.replace(/\s+/g, ' ').trim() };
    const paragraphs = [...(prev.paragraphs || []), paragraph];
    const nodes = [...(prev.nodes || []), ...(r.added_nodes || [])];
    const relations = [...(prev.relations || []), ...(r.added_relations || [])];
    const merged = {
      ...prev, ok: true, round: n, title: r.title || S.title, paragraphs, nodes, relations,
      clusters: r.clusters || prev.clusters || [], added_ids: r.added_ids || [],
      added_relations: r.added_relations || [], explain: r.explain || '', relation_label: r.relation_label || '',
      prev_title: r.prev_title || '', core_title: r.core_title || prev.core_title || '', main_id: r.main_id || '',
      main_title: r.main_title || '', core_question: r.core_question || prev.core_question || '',
      summary: r.summary || prev.summary || '', note: r.note || prev.note || '',
      gate: r.gate || prev.gate, mode: r.mode || prev.mode, edsl: r.edsl || prev.edsl || '',
    };
    S.paragraphs = paragraphs.map((p) => p.text);
    S.states.set(n, merged);
    S.round = n;
    S.viewing = null;
    S.focusPara = n;
    S.selected = null;
    S.scrollPara = true;
    S.lastError = null;
    if (opts.clearInput !== false) { const i = $('#composerInput'); if (i) { i.value = ''; i.style.height = ''; } }
    setBusy(false);
    S.fitPending = S.autoFit;
    render();
    return true;
  } catch (e) {
    S.lastError = e;
    setBusy(false);
    const i = $('#composerInput');
    if (i && opts.clearInput === false) i.value = value;
    setToast(e.message + (e.hint ? ' ' + e.hint : ''));
    return false;
  }
}
async function undo() {
  if (S.busy || !S.round) return;
  const k = S.round - 1;
  S.paragraphs = S.paragraphs.slice(0, -1);
  S.round = k;
  S.states.set(k, S.states.get(k) || EMPTY_STATE());
  S.viewing = null;
  S.focusPara = k;
  S.selected = null;
  S.scrollPara = true;
  S.fitPending = S.autoFit;
  render();
  setToast(k ? '已撤回上一段。' : '已回到空白。');
}
function reset() {
  if (S.busy) return;
  const k = 0;
  S.paragraphs = [];
  S.round = k;
  S.states = new Map([[0, { ...EMPTY_STATE(), title: S.title }]]);
  S.viewing = null;
  S.focusPara = 0;
  S.selected = null;
  S.fitPending = true;
  const i = $('#composerInput'); if (i) { i.value = ''; i.style.height = ''; i.focus(); }
  render();
  setToast('已清空，重新开始。');
}
async function startExample() {
  if (S.busy || S.demo) return;
  if (!S.example) {
    try { S.example = await api('/api/focus/example'); }
    catch (e) { setToast(e.message); return; }
  }
  const ps = S.example.paragraphs || [];
  if (!ps.length) return;
  S.paragraphs = [];
  S.round = 0;
  S.states = new Map([[0, { ...EMPTY_STATE(), title: S.title }]]);
  S.viewing = null;
  S.selected = null;
  S.focusPara = 0;
  S.demo = { i: 0, total: ps.length };
  S.autoFit = true;
  S.fitPending = true;
  render();
  for (let i = 0; i < ps.length; i++) {
    S.demo.i = i + 1;
    renderControls();
    const ok = await appendText(ps[i], { quiet: true, clearInput: false });
    if (!ok) break;
    await sleep(420);
  }
  const done = S.demo.i;
  S.demo = null;
  renderControls();
  render();
  if (done === ps.length) setToast('示例演示完成。点左侧 #段号 可以回放每一步。');
}

/* ── 历史回放 ───────────────────────────────────────────── */
function viewRound(k) {
  k = clamp(Number(k) || 0, 0, S.round);
  S.viewing = k >= S.round ? null : k;
  S.focusPara = k;
  S.selected = null;
  S.scrollPara = false;
  S.fitPending = S.autoFit;
  hideQuote();
  render();
}
function stepRound(dir) {
  if (!S.round) return;
  const cur = S.viewing == null ? S.round : S.viewing;
  let next = cur + dir;
  if (next >= S.round) next = S.round;
  if (next < 0) next = 0;
  viewRound(next);
}

/* ── 选择节点 ───────────────────────────────────────────── */
function selectNode(id) {
  const n = nodeById(id);
  if (!n) return;
  S.selected = id;
  const k = n.round || (n.src ? paraRound(n.src.para) : 0);
  if (n.src) {
    S.focusPara = paraRound(n.src.para) || S.focusPara;
    S.scrollPara = true;
  }
  if (S.viewing == null && k > (S.viewing ?? 0)) {
    // 保持当前视图；节点本来就在当前状态里。
  }
  render();
  requestAnimationFrame(positionQuote);
}

/* ── 事件 ───────────────────────────────────────────────── */
function bindStatic() {
  const vp = $('#graphViewport');
  if (vp) {
    vp.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('[data-node-id]')) return;
      S.drag = { x: e.clientX, y: e.clientY, ox: S.pos.x, oy: S.pos.y };
      S.moved = false;
      vp.classList.add('dragging');
      try { vp.setPointerCapture(e.pointerId); } catch {}
    });
    vp.addEventListener('pointermove', (e) => {
      if (!S.drag) return;
      const dx = e.clientX - S.drag.x, dy = e.clientY - S.drag.y;
      if (Math.abs(dx) + Math.abs(dy) > 3) S.moved = true;
      S.pos.x = S.drag.ox + dx;
      S.pos.y = S.drag.oy + dy;
      S.autoFit = false;
      hideQuote();
      applyTransform(false);
    });
    const endDrag = () => {
      S.drag = null;
      vp.classList.remove('dragging');
    };
    vp.addEventListener('pointerup', endDrag);
    vp.addEventListener('pointercancel', endDrag);
    vp.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = vp.getBoundingClientRect();
      const px = e.clientX - rect.left, py = e.clientY - rect.top;
      const old = S.pos.scale;
      const next = clamp(old * Math.exp(-e.deltaY * 0.0014), 0.45, 2.2);
      S.pos.x = px - (px - S.pos.x) * (next / old);
      S.pos.y = py - (py - S.pos.y) * (next / old);
      S.pos.scale = next;
      S.autoFit = false;
      hideQuote();
      applyTransform(false);
    }, { passive: false });
    vp.addEventListener('click', (e) => {
      if (S.moved) { S.moved = false; return; }
      const node = e.target.closest('[data-node-id]');
      if (node) selectNode(node.dataset.nodeId);
      else { S.selected = null; hideQuote(); render(); }
    });
  }
  const input = $('#composerInput');
  if (input) {
    input.addEventListener('keydown', (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        appendText(input.value);
      }
    });
    input.addEventListener('input', () => {
      input.style.height = 'auto';
      input.style.height = `${Math.min(180, Math.max(58, input.scrollHeight))}px`;
    });
  }
}
function toggleDebug() {
  S.debug = !S.debug;
  const d = $('#debugDrawer');
  if (d) d.classList.toggle('open', S.debug);
  if (S.debug) renderDebug();
}
function cycleTheme() {
  S.theme = S.theme === 'auto' ? 'light' : S.theme === 'light' ? 'dark' : 'auto';
  localStorage.setItem('prism-theme', S.theme);
  render();
}
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;
  if (act === 'append') {
    const i = $('#composerInput');
    await appendText(i ? i.value : '');
  } else if (act === 'undo') undo();
  else if (act === 'reset') reset();
  else if (act === 'example') startExample();
  else if (act === 'para') viewRound(Number(el.dataset.round));
  else if (act === 'fit') { S.autoFit = true; S.fitPending = true; render(); }
  else if (act === 'theme') cycleTheme();
  else if (act === 'debug') toggleDebug();
});
document.addEventListener('keydown', (e) => {
  const tag = (e.target.tagName || '').toLowerCase();
  const typing = ['input', 'textarea', 'select'].includes(tag) || e.target.isContentEditable;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'i') {
    e.preventDefault();
    toggleDebug();
    return;
  }
  if (e.key === 'Escape') {
    if (S.debug) { toggleDebug(); return; }
    if (S.selected) { S.selected = null; hideQuote(); render(); return; }
    if (S.viewing != null) { viewRound(S.round); return; }
    return;
  }
  if (typing) return;
  if (e.key === 'ArrowUp') { e.preventDefault(); stepRound(-1); }
  else if (e.key === 'ArrowDown') { e.preventDefault(); stepRound(1); }
});
window.addEventListener('resize', () => {
  if (S.autoFit) fit(false);
});

/* ── 启动 ───────────────────────────────────────────────── */
async function boot() {
  shell();
  try {
    const [ns, ex] = await Promise.all([
      api('/api/focus/new', { title: '逐段读懂一篇文章' }),
      api('/api/focus/example'),
    ]);
    S.paragraphs = [];
      S.round = 0;
    S.states = new Map([[0, ns]]);
    S.example = ex;
    S.title = ns.title || S.title;
    S.fitPending = false;
    render();
    const i = $('#composerInput'); if (i) i.focus();
  } catch (e) {
    setToast(e.message + (e.hint ? ' ' + e.hint : ''));
    $('#graphEmpty').innerHTML = `<div class="box"><b>服务暂时不可用</b><p>${esc(e.message)}</p></div>`;
  }
}
boot();
