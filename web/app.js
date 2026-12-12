/* Aura-Prism · 逐段读懂一篇文章：零构建前端，只做一件事。 */
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const safeJSON = (o) => JSON.stringify(o).replace(/\\(.)/g, (m, c) => (c === '"' ? '\\u0022' : m));

const ROLE = {
  core: '核心命题', analogy: '概念 / 类比', evidence: '例证', turn: '转折',
  premise: '前提', conclusion: '结论', develop: '展开', concept: '概念', claim: '主张',
};
const EMPTY_STATE = () => ({
  round: 0, title: '逐段理解', nodes: [], relations: [], clusters: [], paragraphs: [],
  added_ids: [], added_relations: [], explain: '', relation_label: '', mode: 'offline', edsl: '',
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
          <span class="label">理解图</span><span class="count" id="graphCount"></span>
          <div class="graph-tools">
            <button class="btn tiny" data-act="fit">居中适配</button>
            <span class="zoom-label" id="zoomLabel">100%</span>
          </div>
        </div>
        <div class="graph-viewport" id="graphViewport">
          <div class="graph-stage" id="graphStage"></div>
          <div class="graph-empty" id="graphEmpty">
            <div class="box">
              <b>图会一段一段长出来</b>
              <p>贴入一段原文，右侧只增加这一段带来的理解。<br>点节点回看原文，点左侧 #段号 回放当时的图。</p>
            </div>
          </div>
          <div class="quote-tip" id="quoteTip"></div>
          <div class="ghost-note">拖动平移 · 滚轮缩放</div>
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
const GEO = { W: 204, H: 58, PADX: 26, PADY: 20, CLW: 288, CLGAP: 54, ROWGAP: 16, HEAD: 42 };
function wrapTitle(title, max = 9) {
  const chars = [...String(title || '')];
  if (chars.length <= max) return [chars.join('')];
  return [chars.slice(0, max).join(''), chars.slice(max, max * 2).join('')];
}
function layoutGraph(st) {
  const nodes = st.nodes || [];
  const clusters = (st.clusters || []).filter((c) => c && c.id);
  const known = new Set(clusters.map((c) => c.id));
  for (const n of nodes) if (!known.has(n.cluster)) { clusters.push({ id: n.cluster || 'c0', label: '主题', from: n.round, to: n.round }); known.add(n.cluster); }
  const positions = new Map();
  const boxes = [];
  let maxH = 0;
  clusters.forEach((c, ci) => {
    const list = nodes.filter((n) => n.cluster === c.id);
    const x = GEO.PADX + ci * (GEO.CLW + GEO.CLGAP);
    const h = GEO.HEAD + Math.max(1, list.length) * (GEO.H + GEO.ROWGAP) + 12;
    maxH = Math.max(maxH, h);
    boxes.push({ c, x, y: GEO.PADY, w: GEO.CLW, h });
    list.forEach((n, ri) => positions.set(n.id, {
      x: x + 22, y: GEO.PADY + GEO.HEAD + ri * (GEO.H + GEO.ROWGAP), w: GEO.W, h: GEO.H,
    }));
  });
  const sameH = Math.max(maxH, 160);
  for (const b of boxes) b.h = sameH;
  const width = GEO.PADX * 2 + Math.max(1, clusters.length) * GEO.CLW + Math.max(0, clusters.length - 1) * GEO.CLGAP;
  const height = GEO.PADY * 2 + Math.max(220, sameH);
  return { positions, boxes, width, height, nodes };
}
function markerDefs() {
  return `<defs>
    <marker id="ar" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0L10,5L0,10z" fill="var(--border-strong)"/></marker>
    <marker id="ar-hot" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0L10,5L0,10z" fill="var(--accent)"/></marker>
    <marker id="ar-warn" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0L10,5L0,10z" fill="var(--amber)"/></marker>
    <marker id="ar-bad" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0L10,5L0,10z" fill="var(--red)"/></marker>
  </defs>`;
}
function edgePath(a, b, same) {
  if (same) {
    // 同一主题簇内：沿右侧留白走线，不穿过节点；标签落在留白里。
    const x1 = a.x + a.w, y1 = a.y + a.h / 2, x2 = b.x + b.w, y2 = b.y + b.h / 2;
    const gx = Math.max(x1, x2) + 18;
    return { d: `M${x1},${y1} C${gx},${y1} ${gx},${y2} ${x2},${y2}`, x: gx, y: (y1 + y2) / 2 };
  }
  // 跨主题簇：从右缘走到下一簇左缘，标签留在簇间空隙。
  const x1 = a.x + a.w, y1 = a.y + a.h / 2, x2 = b.x, y2 = b.y + b.h / 2;
  const bend = Math.max(22, Math.abs(x2 - x1) * 0.32);
  return { d: `M${x1},${y1} C${x1 + bend},${y1} ${x2 - bend},${y2} ${x2},${y2}`, x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
}
function renderGraph() {
  const st = viewState();
  const stage = $('#graphStage');
  const empty = $('#graphEmpty');
  const nodes = st.nodes || [];
  const rels = st.relations || [];
  const newIds = new Set((st.added_ids || []).map(String));
  const newRels = new Set((st.added_relations || []).map((r) => `${r.from}>${r.to}`));
  $('#graphCount').textContent = nodes.length ? `${nodes.length} 个节点 · ${rels.length} 条关系` : '';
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
  const { positions, boxes, width, height } = S.layout;
  const parts = [markerDefs()];
  for (const box of boxes) {
    const c = box.c;
    const range = Number(c.from) === Number(c.to) ? `第 ${c.from} 段` : `第 ${c.from}–${c.to} 段`;
    parts.push(`<rect class="cluster-bg" x="${box.x}" y="${box.y}" width="${box.w}" height="${box.h}" rx="14"/>`);
    parts.push(`<text class="cluster-label" x="${box.x + 20}" y="${box.y + 24}">${esc(c.label || '主题')}</text>`);
    parts.push(`<text class="cluster-meta" x="${box.x + 20}" y="${box.y + 39}">${esc(range)}</text>`);
  }
  for (const r of rels) {
    const chain = /-a$/.test(r.from) && /-a$/.test(r.to);
    const a = positions.get(chain ? r.to : r.from), b = positions.get(chain ? r.from : r.to);
    if (!a || !b) continue;
    const same = a.x === b.x;
    const p = edgePath(a, b, same);
    const hot = newRels.has(`${r.from}>${r.to}`);
    const cls = ['edge', r.type || 'supports', hot ? 'is-new' : '', chain ? '' : 'secondary'].filter(Boolean).join(' ');
    const marker = r.type === 'refutes' ? 'ar-bad' : r.type === 'contrasts' ? 'ar-warn' : hot ? 'ar-hot' : 'ar';
    parts.push(`<path class="${cls}" d="${p.d}" marker-end="url(#${marker})"/>`);
    if (chain || nodes.length <= 6) {
      const label = r.label || (r.type === 'contrasts' ? '转折' : r.type === 'depends' ? '因为' : r.type === 'refutes' ? '反驳' : '推进');
      const lw = [...label].length * 11 + 10;
      const lx = p.x;
      const ly = p.y;
      parts.push(`<rect x="${lx - lw / 2}" y="${ly - 9}" width="${lw}" height="16" rx="6" fill="var(--surface)" opacity="0.92"/>`);
      parts.push(`<text class="rel-label ${hot ? 'on-new' : ''}" x="${lx}" y="${ly + 2}" text-anchor="middle">${esc(label)}</text>`);
    }
  }
  for (const n of nodes) {
    const p = positions.get(n.id);
    if (!p) continue;
    const lines = wrapTitle(n.title, 9);
    const role = n.role || 'develop';
    const sel = S.selected === n.id ? 'is-sel' : '';
    const fresh = newIds.has(n.id) ? 'is-new' : '';
    const quote = n.src ? n.src.quote || '' : '';
    parts.push(`<g class="node role-${esc(role)} ${sel} ${fresh}" data-node-id="${esc(n.id)}" transform="translate(${p.x},${p.y})">
      <rect class="node-bg" width="${GEO.W}" height="${GEO.H}" rx="9"/>
      <text class="role-tag" x="12" y="14">${esc(ROLE[role] || '理解')}</text>
      <text class="node-title" x="12" y="32">${lines.map((l, i) => `<tspan x="12" dy="${i ? '16' : '0'}">${esc(l)}</tspan>`).join('')}</text>
      ${fresh ? '<circle class="new-dot" cx="' + (GEO.W - 11) + '" cy="11" r="2.6"/>' : ''}
      <title>${esc(n.title)}${quote ? '\n「' + esc(quote) + '」' : ''}</title>
    </g>`);
  }
  stage.innerHTML = `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" aria-label="逐段理解图">${parts.join('')}</svg>`;
  applyTransform(false);
  if (S.fitPending) {
    S.fitPending = false;
    requestAnimationFrame(() => fit(true));
  }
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
  const maxScale = (S.layout.boxes || []).length <= 2 ? 1.55 : 1.12;
  const scale = clamp(Math.min((vw - 40) / S.layout.width, (vh - 34) / S.layout.height), 0.45, maxScale);
  S.pos.scale = scale;
  S.pos.x = (vw - S.layout.width * scale) / 2;
  S.pos.y = (vh - S.layout.height * scale) / 2;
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
    <div>stateless step · paragraphs: ${S.paragraphs.length}<br>round: ${S.round} · viewing: ${S.viewing == null ? 'live' : S.viewing}<br>nodes: ${(st.nodes || []).length} · relations: ${(st.relations || []).length} · mode: ${esc(st.mode || '—')}</div>
    <h3>最近请求</h3><div>${logs}</div>
    <h3>本段 EDSL</h3><pre>${esc(st.edsl || '（尚无）')}</pre>`;
}
function render() {
  document.documentElement.dataset.theme = S.theme === 'auto' ? '' : S.theme;
  renderFlow();
  renderGraph();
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
      prev_title: r.prev_title || '', core_title: r.core_title || '', main_id: r.main_id || '',
      main_title: r.main_title || '', summary: r.summary || prev.summary || '',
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
