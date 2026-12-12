/* Aura-Prism reader: zero-build, native ES module. */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const now = () => performance.now();

const SCENES = {
  read: { label: '普通阅读', icon: 'book' },
  paper: { label: '论文精读', icon: 'paper' },
  guided: { label: '逐段伴读', icon: 'steps' },
  compare: { label: '双文对照', icon: 'compare' },
  session: { label: '对话阅读', icon: 'chat' },
};
const VIEWS = {
  paper: { label: '论文精读', scene: 'paper' },
  guided: { label: '逐段伴读', scene: 'guided' },
  conversation: { label: '对话布局' },
  arguments: { label: '论证图' },
  matrix: { label: '对照矩阵' },
  sandbox: { label: '机制沙盒' },
  compare: { label: '双文对照' },
  timeline: { label: '时间线' },
  tree: { label: '层级树' },
};
const SCENE_DEFAULT = { paper: 'paper', guided: 'guided', compare: 'compare', read: 'arguments', session: 'conversation' };
const COLORS = { thesis: 'var(--thesis)', assumption: 'var(--assumption)', conclusion: 'var(--conclusion)', evidence: 'var(--evidence)', concept: 'var(--concept)', model: 'var(--muted)', method: 'var(--concept)', result: 'var(--conclusion)', limitation: 'var(--warn)' };
const KN = { thesis: '论点', assumption: '前提假设', conclusion: '结论', evidence: '证据', concept: '概念', model: '机制', method: '方法步骤', result: '实验结果', limitation: '局限' };
const RN = { supports: '支撑', depends: '依赖', causes: '导致', contrasts: '对照', refutes: '反驳' };
const REL_LABEL = ['引入主题', '补充证据', '展开说明', '提出转折', '给出反例', '修正前文', '总结收束', '与上文无关的插入'];

const S = {
  ready: false, screen: 'home', docs: new Map(), samples: [],
  docId: null, scene: 'read', view: 'arguments', para: 1, zoom: 1,
  sel: null, highlight: null, disabled: new Set(), prop: null,
  drawer: false, drawerTab: 'source', palette: false, paletteQ: '', paletteSel: 0,
  help: false, paste: false, menu: false, viewMenu: false, compareMenu: false,
  log: [], logSel: 0, comparing: null, compareA: null, compareB: null, diffResult: null, diffLoading: false,
  theme: localStorage.getItem('prism-theme') || 'auto',
  compiling: null, compileTimer: null, toast: null, toastTimer: null,
  lastDebug: null, paper: null, readSession: null, session: null,
  readSteps: {}, readStep: null, readProgress: 1, readLoading: false, readError: null, readToken: 0, readPrefetch: {},
  sessionTurns: [], sessionPending: false, sessionViewTurn: null, sessionBusy: false,
  states: {}, diffKey: null, diffError: null, openStep: null, graphScale: 1, recommendDismissed: false, followup: null, workspace: null, compareMode: 'content',
};

/* ── network ─────────────────────────────────────────────── */
// 服务端已先用严格 JSON 语法扫描，规避 aura nightly json-parse 对非法输入的静默损坏（cybrid-systems/aura#5914）。
// 客户端仍把已转义引号写成合法 JSON 的 \u0022 作为低成本防护，并校验响应必须是对象。
const safeJSON = (o) => JSON.stringify(o).replace(/\\(.)/g, (m, c) => (c === '"' ? '\\u0022' : m));
async function api(path, body, opts = {}) {
  const method = body === undefined ? 'GET' : 'POST';
  const started = now();
  const entry = { method, path, body, status: 0, ms: 0, error: null, ts: new Date() };
  const rec = () => { entry.ms = Math.round(now() - started); S.log.unshift(entry); if (S.log.length > 40) S.log.pop(); };
  let res;
  try {
    res = await fetch(path, body === undefined ? { method } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: safeJSON(body) });
  } catch (e) {
    entry.error = '网络连接失败'; rec();
    throw Object.assign(new Error('网络连接失败，请确认服务仍在运行。'), { code: 'E_NETWORK', hint: '刷新页面或重新启动服务后再试。' });
  }
  entry.status = res.status;
  let data;
  const text = await res.text();
  try { data = text ? JSON.parse(text) : {}; } catch (e) {
    entry.error = 'E_BAD_RESPONSE'; rec();
    throw Object.assign(new Error('服务端返回了无法解析的内容。'), { code: 'E_BAD_RESPONSE', hint: '请刷新后重试；若持续出现，请打开开发者抽屉查看请求。' });
  }
  if (!res.ok || data.ok === false || data.error) {
    const err = data.error && typeof data.error === 'object' ? data.error : null;
    const msg = err ? err.message : (typeof data.error === 'string' ? data.error : `请求失败（${res.status}）`);
    entry.error = err ? err.code : 'E_HTTP';
    rec();
    throw Object.assign(new Error(msg || '请求失败'), { code: entry.error, hint: err ? err.hint : '', detail: err ? err.detail : null, status: res.status });
  }
  rec();
  return data;
}

/* ── icons ───────────────────────────────────────────────── */
const PATHS = {
  spark: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M18.4 5.6l-2.8 2.8M8.4 15.6l-2.8 2.8"/>',
  book: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v16H6.5A2.5 2.5 0 0 0 4 21.5z"/><path d="M4 18.5A2.5 2.5 0 0 1 6.5 16H20"/>',
  paper: '<path d="M7 3h7l4 4v14H7z"/><path d="M14 3v5h4M9.5 12h5M9.5 16h5"/>',
  steps: '<path d="M4 6h6M4 12h10M4 18h14"/><path d="M18 4l2 2-2 2"/>',
  compare: '<path d="M4 5h7v14H4zM13 5h7v14h-7z"/><path d="M8 9h-1M17 9h-1"/>',
  upload: '<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3"/>',
  paste: '<path d="M9 4h6v3H9z"/><path d="M8 5H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/>',
  file: '<path d="M7 3h7l4 4v14H7z"/><path d="M14 3v5h4"/>',
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  more: '<circle cx="5" cy="12" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="19" cy="12" r="1.3"/>',
  code: '<path d="M8 9l-4 3 4 3M16 9l4 3-4 3M13 5l-2 14"/>',
  check: '<path d="M4 12l5 5L20 6"/>',
  home: '<path d="M4 11l8-7 8 7"/><path d="M6 10v10h12V10"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M19.1 4.9l-1.4 1.4M6.3 17.7l-1.4 1.4"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9a2.5 2.5 0 1 1 4 2c-.9.7-1.5 1.2-1.5 2.3M12 17h.01"/>',
  down: '<path d="M6 9l6 6 6-6"/>',
  left: '<path d="M15 6l-6 6 6 6"/>',
  right: '<path d="M9 6l6 6-6 6"/>',
  refresh: '<path d="M20 11a8 8 0 1 0-2.3 6.7"/><path d="M20 4v7h-7"/>',
  chat: '<path d="M4 5h16v11H8l-4 4z"/><path d="M8 9h8M8 12h5"/>',
  save: '<path d="M5 4h12l2 2v14H5z"/><path d="M8 4v6h8V4M8 15h8"/>',
  folder: '<path d="M3 6h6l2 2h10v10H3z"/><path d="M3 10h18"/>',
  download: '<path d="M12 4v10m0 0l-4-4m4 4l4-4M5 20h14"/>',
};
function icon(name, cls = 'ic') { return `<svg class="${cls}" viewBox="0 0 24 24" aria-hidden="true">${PATHS[name] || ''}</svg>`; }

/* ── state helpers ───────────────────────────────────────── */
const doc = () => (S.docId ? S.docs.get(S.docId) : null);
const paras = (d = doc()) => (d && d.paragraphs) || [];
const allNodes = (d = doc()) => d && d.doc ? [...(d.doc.concepts || []), ...(d.doc.claims || []), ...(d.doc.evidence || []), ...(d.doc.methods || []), ...(d.doc.results || []), ...(d.doc.limitations || []), ...(d.doc.models || [])] : [];
const kindOf = (n) => n.kind || n.type || 'concept';
const refOf = (d) => (!d ? null : d.sample ? d.id : { edsl: d.edsl, text: d.text || '' });
const paraOf = (id) => paras().find((p) => p.id === id);
const pageLabel = (pid) => { const p = paraOf(pid); return p && p.page ? `p.${esc(p.page)}` : esc(pid || ''); };
const pageBadge = (pid) => `<span class="pagebadge" title="原文位置">${pageLabel(pid)}</span>`;
const sceneLabel = (s) => (SCENES[s] || SCENES.read).label;
const defaultView = (scene) => SCENE_DEFAULT[scene] || 'arguments';
const docTitle = (d) => (d && (d.title || (d.doc && d.doc.title))) || '未命名文档';

function uniqueId(base) { let id = base || 'doc'; let i = 1; while (S.docs.has(id)) { id = `${base}-${i++}`; } return id; }
function setToast(msg) {
  S.toast = msg;
  clearTimeout(S.toastTimer);
  S.toastTimer = setTimeout(() => { S.toast = null; renderOverlays(); }, 3600);
  renderOverlays();
}
function syncHash() {
  if (S.screen === 'home') { history.replaceState(null, '', '#/'); return; }
  if (!S.docId) return;
  const q = new URLSearchParams({ scene: S.scene, view: S.view, p: String(S.para) });
  history.replaceState(null, '', `#/read/${encodeURIComponent(S.docId)}?${q}`);
}
function refresh() { syncHash(); render(); }
function goHome() { S.screen = 'home'; S.menu = S.viewMenu = S.drawer = false; S.compiling = null; refresh(); }

/* ── boot & routing ──────────────────────────────────────── */
async function boot() {
  render();
  try {
    const r = await api('/api/samples');
    S.samples = r.samples || [];
    for (const s of S.samples) S.docs.set(s.id, { id: s.id, title: s.title, scene: s.scene || 'read', meta: s, sample: true, summary: true });
    S.ready = true;
    const route = parseHash();
    if (route && S.docs.has(route.id)) await openDoc(route.id, route);
    else refresh();
  } catch (e) {
    S.ready = true;
    setToast(e.message);
    render();
  }
}
function parseHash() {
  const h = location.hash || '#/';
  const m = h.match(/^#\/read\/([^?]+)(?:\?(.*))?$/);
  if (!m) return null;
  const id = decodeURIComponent(m[1]);
  const q = new URLSearchParams(m[2] || '');
  return { id, scene: q.get('scene') || null, view: q.get('view') || null, para: Number(q.get('p')) || 1 };
}
window.addEventListener('hashchange', async () => {
  const r = parseHash();
  if (!r) { S.screen = 'home'; render(); return; }
  if (S.docs.has(r.id)) await openDoc(r.id, r);
});

async function ensureDoc(id) {
  const d = S.docs.get(id);
  if (!d) return null;
  if (d.doc) return d;
  const full = await api(`/api/doc/${encodeURIComponent(id)}`);
  Object.assign(d, full, { summary: false });
  S.docs.set(id, d);
  return d;
}
async function openDoc(id, opts = {}) {
  const known = S.docs.get(id);
  if (!known) { setToast('找不到这份文档，可能已随刷新丢失。'); return; }
  S.screen = 'read';
  S.docId = id;
  S.menu = S.viewMenu = S.palette = S.help = S.paste = false;
  S.compiling = null;
  const d = await ensureDoc(id);
  S.scene = opts.scene || d.scene || 'read';
  S.view = opts.view || ((S.scene === 'read' && d.recommended_view) ? d.recommended_view : defaultView(S.scene));
  S.para = clamp(Number(opts.para) || 1, 1, Math.max(1, paras(d).length));
  S.sel = null; S.highlight = null; S.disabled = new Set(); S.prop = null; S.openStep = null; S.graphScale = 1; S.recommendDismissed = false; S.followup = null;
  S.diffResult = null; S.diffLoading = false; S.diffKey = null;
  S.lastDebug = d.mode && d.mode !== 'sample' ? { mode: d.mode, elapsed: d.elapsed, chars: (d.text || '').length, attempts: d.attempts, notes: d.notes } : null;
  S.diffError = null;
  S.compareA = S.scene === 'compare' ? id : null;
  S.compareB = S.scene === 'compare' ? (id === 'monolith-first' ? 'services-first' : 'monolith-first') : null;
  S.paper = d.paper || null;
  S.readSession = null; S.readSteps = {}; S.readStep = null; S.readProgress = 1;
  S.readLoading = false; S.readError = null; S.readToken += 1; S.readPrefetch = {};
  S.sessionTurns = (d.session && d.turns) ? d.turns : []; S.sessionPending = false; S.sessionViewTurn = null;
  refresh();
  if (S.scene === 'guided' || S.view === 'guided') startRead(d);
  requestAnimationFrame(() => scrollPara(S.para, 'auto'));
}

/* ── rendering ───────────────────────────────────────────── */
function render() {
  document.documentElement.dataset.theme = S.theme === 'auto' ? '' : S.theme;
  const app = $('#app');
  if (S.screen === 'home') app.innerHTML = viewHome();
  else app.innerHTML = viewReader();
  renderOverlays();
  if (S.screen === 'home') bindHome();
  if (S.screen === 'read') bindReader();
}

function sceneCards() {
  return [
    { scene: 'paper', title: '论文精读', desc: '先看一页纸：核心命题、方法、实验与局限，页码可回跳。', doc: 'paper-attention', icon: 'paper' },
    { scene: 'guided', title: '长文逐段伴读', desc: '一段段往下读，解释画布随进度生长，不再一次吞下整张图。', doc: 'deep-reading', icon: 'steps' },
    { scene: 'compare', title: '双文观点对照', desc: '把两篇对立文章放在一起，看清共识、分歧与各自独有。', doc: 'monolith-first', icon: 'compare' },
  ];
}
function viewHome() {
  const cards = sceneCards().map((c) => `
    <button class="scene-card" data-act="scene-card" data-scene="${c.scene}" data-id="${c.doc}">
      <span class="sc-ic">${icon(c.icon)}</span>
      <h3>${esc(c.title)}</h3>
      <p>${esc(c.desc)}</p>
      <span class="go">打开样例 ${icon('arrow', 'ic')}</span>
    </button>`).join('');
  const recent = [...S.docs.values()].filter((d) => !d.sample && d.doc);
  return `
  <div class="home">
    <div class="home-top">
      <button class="brand" data-act="home">Aura-<b>Prism</b></button>
      <div class="row">
        <button class="btn ghost small" data-act="theme" title="切换主题">${icon('sun')} <span>${S.theme === 'auto' ? '跟随系统' : S.theme === 'light' ? '浅色' : '深色'}</span></button>
        <button class="btn ghost small" data-act="palette" title="命令面板">${icon('spark')} ⌘K</button>
      </div>
    </div>
    <main class="hero">
      <div class="hero-kicker">阅读 · 理解 · 核对</div>
      <h1>把长文读成一页纸的结构</h1>
      <p class="lead">把论文、报告或长文放进来。原文留在左边，右边只显示此刻最值得看的那种解释；每一条结论都能回到原文那一句。</p>
      <section class="drop" id="drop" aria-label="拖放文档">
        <div class="drop-ic">${icon('upload', 'ic')}</div>
        <p class="drop-title">把 PDF 或文章拖到这里</p>
        <p class="drop-sub">支持 Markdown、TXT、HTML、PDF · PDF 文字层在浏览器本地抽取</p>
        <div class="drop-actions">
          <button class="btn primary" data-act="pick">${icon('file')} 选择文件</button>
          <button class="btn" data-act="paste">${icon('paste')} 粘贴文字</button>
        </div>
      </section>
      <div class="cards">${cards}</div>
      <div class="home-extra"><button class="btn ghost" data-act="new-session">${icon('chat')} 从一段对话开始阅读</button></div>
      ${recent.length ? `<section class="recent"><h2>本次打开</h2><div class="recent-list">${recent.map((d) => `<button class="recent-item" data-act="open" data-id="${esc(d.id)}">${icon('file')} <span class="grow">${esc(docTitle(d))}</span><span class="muted small">${sceneLabel(d.scene)}</span></button>`).join('')}</div></section>` : ''}
      <p class="home-foot">${S.ready ? '一条命令启动 · 前端修改刷新即生效 · 所有解释先核对原文' : '正在载入样例…'}</p>
    </main>
  </div>`;
}

function viewReader() {
  const d = doc();
  if (!d || !d.doc) return `<div class="reader"><div class="empty" style="margin:auto">正在载入…</div></div>`;
  const v = VIEWS[S.view] || VIEWS.arguments;
  const views = availableViews();
  return `
  <div class="reader">
    <header class="topbar">
      <button class="brand" data-act="home" title="回到首屏">Aura-<b>Prism</b></button>
      <div class="doc-title"><span class="t">${esc(docTitle(d))}</span><span class="scene-badge">${esc(sceneLabel(S.scene))}</span></div>
      <span class="grow"></span>
      <button class="tool-btn" data-act="menu" title="更多">${icon('more')}</button>
    </header>
    <main class="split">
      <section class="source-pane" id="sourcePane"><div class="source-inner">${viewSource(d)}</div></section>
      <aside class="canvas-pane">
        <div class="canvas-head">
          <span class="view-name">${esc(v.label)}</span>
          <div class="canvas-tools">
            <div class="seg" role="group" aria-label="解释粒度">
              <button data-act="zoom" data-z="0" class="${S.zoom === 0 ? 'on' : ''}" title="概览">概览</button>
              <button data-act="zoom" data-z="1" class="${S.zoom === 1 ? 'on' : ''}" title="标准">标准</button>
              <button data-act="zoom" data-z="2" class="${S.zoom === 2 ? 'on' : ''}" title="细节">细节</button>
            </div>
            <button class="tool-btn" data-act="view-menu" title="切换解释视图">${icon('down')}</button>
          </div>
        </div>
        <div class="canvas-body" id="canvas">${recommendCard(d)}${viewCanvas(d)}</div>
      </aside>
    </main>
  </div>`;
}

function recommendCard(d) {
  if (S.scene !== 'read' || !d.recommended_view || S.recommendDismissed) return '';
  const label = VIEWS[d.recommended_view]?.label || d.recommended_view;
  const current = S.view === d.recommended_view;
  return `<div class="card tight rec-card"><div><b>推荐视图：${esc(label)}</b><span class="small mut"> ${esc(d.recommend_reason || '')}</span></div><div class="row">${current ? '<span class="pill ok">已按推荐打开</span>' : `<button class="btn small" data-act="rec-use" data-view="${esc(d.recommended_view)}">切换</button>`}<button class="btn small ghost" data-act="rec-dismiss">知道了</button></div></div>`;
}
function availableViews() {
  const base = ['paper', 'guided', 'arguments', 'matrix', 'sandbox', 'compare', 'timeline', 'tree'];
  const preferred = { paper: ['paper', 'arguments', 'sandbox', 'timeline', 'tree'], guided: ['guided', 'arguments', 'timeline', 'tree'], compare: ['compare', 'matrix', 'arguments'], session: ['conversation', 'arguments', 'timeline', 'tree'], read: ['arguments', 'matrix', 'sandbox', 'timeline', 'tree', 'paper'] };
  const order = preferred[S.scene] || base;
  return order.concat(base.filter((v) => !order.includes(v)));
}

function viewSource(d) {
  if (d.session) return viewChat(d);
  const ps = paras(d);
  const total = ps.length;
  const hlabel = S.scene === 'guided' ? `第 ${S.para} / ${total} 段 · ${pageLabel(ps[S.para - 1]?.id) || ''}` : `${total} 段`;
  const srcinfo = d.source ? ` · ${esc(d.source.filename)}${Number(d.source.pages) > 1 ? ` · ${d.source.pages} 页` : ''}` : '';
  return `
    <div class="source-head"><h2>原文</h2><div class="src-meta">${esc(docTitle(d))} · ${hlabel}${srcinfo}${d.meta && d.meta.kind ? ' · ' + esc(d.meta.kind) : ''}</div></div>
    ${ps.map((p, i) => {
      const n = i + 1;
      const cls = ['para'];
      if (p.heading) cls.push('h', 'h' + Math.min(3, Number(p.heading) || 1));
      if (S.scene === 'guided' || S.view === 'guided') cls.push(n < S.para ? 'read' : n === S.para ? 'current' : 'unread');
      if (S.highlight && S.highlight.para === p.id) cls.push('hl');
      const body = paraHTML(p);
      return `<div class="${cls.join(' ')}" data-act="para" data-n="${n}" data-para="${esc(p.id)}" data-para-n="${n}">${p.page ? `<span class="pagebadge">p.${esc(p.page)}</span>` : ''}${body}</div>`;
    }).join('')}`;
}
function paraHTML(p) {
  const raw = p.text || '';
  if (!S.highlight || S.highlight.para !== p.id || !S.highlight.quote) return esc(raw);
  const q = String(S.highlight.quote).replace(/\s+/g, ' ').trim();
  const hay = raw.replace(/\s+/g, ' ');
  const i = hay.indexOf(q);
  if (i < 0) return esc(raw);
  // Map the collapsed index back to the raw string by walking both.
  let ri = 0, hi = 0, start = -1, end = -1;
  while (ri < raw.length && hi < hay.length) {
    if (start < 0 && hi === i) start = ri;
    if (hi === i + q.length) { end = ri; break; }
    if (/\s/.test(raw[ri])) { while (ri < raw.length && /\s/.test(raw[ri])) ri++; hi++; }
    else { ri++; hi++; }
  }
  if (start < 0) return esc(raw);
  if (end < 0) end = Math.min(raw.length, start + q.length);
  return `${esc(raw.slice(0, start))}<mark>${esc(raw.slice(start, end))}</mark>${esc(raw.slice(end))}`;
}

function viewCanvas(d) {
  switch (S.view) {
    case 'paper': return viewPaper(d);
    case 'guided': return viewGuided(d);
    case 'conversation': return viewConversation(d);
    case 'compare': return viewCompare(d);
    case 'matrix': return viewMatrix(d);
    case 'sandbox': return viewSandbox(d);
    case 'timeline': return viewTimeline(d);
    case 'tree': return viewTree(d);
    default: return viewArguments(d);
  }
}

/* ── arguments graph ─────────────────────────────────────── */
function visibleNodes(d) {
  const ns = allNodes(d);
  if (S.zoom === 2) return ns.filter((n) => n.type !== 'model');
  if (S.zoom === 1) return ns.filter((n) => n.type !== 'model' && (n.type !== 'evidence' || (d.doc.evidence || []).length < 8));
  return ns.filter((n) => ['thesis', 'conclusion', 'assumption'].includes(kindOf(n)));
}
function wrapText(t, n, max = 3) { const out = []; for (let i = 0; i < t.length && out.length < max; i += n) out.push(t.slice(i, i + n)); if (t.length > n * max) out[max - 1] = out[max - 1].slice(0, n - 1) + '…'; return out; }
function viewArguments(d) {
  const docData = d.doc;
  const ns = visibleNodes(d);
  const ids = new Set(ns.map((n) => n.id));
  const rels = (docData.relations || []).filter((r) => ids.has(r.from) && ids.has(r.to));
  const rank = {}; ns.forEach((n) => rank[n.id] = 0);
  const flow = rels.filter((r) => r.type !== 'contrasts' && r.type !== 'refutes').map((r) => r.type === 'depends' ? [r.to, r.from] : [r.from, r.to]);
  for (let k = 0; k < ns.length; k++) {
    let changed = false;
    for (const [a, b] of flow) if (rank[b] < rank[a] + 1 && rank[a] + 1 < ns.length) { rank[b] = rank[a] + 1; changed = true; }
    if (!changed) break;
  }
  const cols = {}; ns.forEach((n) => (cols[rank[n.id]] = cols[rank[n.id]] || []).push(n));
  const W = 182, H = 58, GX = 62, GY = 14, pos = {}; let maxH = 0;
  Object.keys(cols).sort((a, b) => a - b).forEach((c, ci) => cols[c].forEach((n, ri) => { pos[n.id] = { x: 16 + ci * (W + GX), y: 16 + ri * (H + GY) }; maxH = Math.max(maxH, 32 + (ri + 1) * (H + GY)); }));
  const width = Math.max(360, 32 + Object.keys(cols).length * (W + GX));
  let svg = `<svg width="${width}" height="${Math.max(120, maxH)}" style="min-width:100%"><defs><marker id="ar" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0,0L10,5L0,10z" fill="var(--border-strong)"/></marker></defs>`;
  for (const r of rels) {
    const a = pos[r.from], b = pos[r.to]; if (!a || !b) continue;
    const dash = r.type === 'contrasts' || r.type === 'refutes';
    const [p, q] = r.type === 'depends' ? [b, a] : [a, b];
    const x1 = p.x + W, y1 = p.y + H / 2, x2 = q.x, y2 = q.y + H / 2;
    const col = r.type === 'refutes' ? 'var(--bad)' : r.type === 'contrasts' ? 'var(--assumption)' : 'var(--border-strong)';
    const path = dash ? `M${a.x + W / 2},${a.y + H} C${a.x + W / 2},${a.y + H + 56} ${b.x + W / 2},${b.y + H + 56} ${b.x + W / 2},${b.y + H}` : `M${x1},${y1} C${x1 + 36},${y1} ${x2 - 36},${y2} ${x2},${y2}`;
    svg += `<path d="${path}" fill="none" stroke="${col}" stroke-width="1.3" ${dash ? 'stroke-dasharray="5 4"' : 'marker-end="url(#ar)"'} data-act="relation-followup" data-from="${esc(r.from)}" data-to="${esc(r.to)}" style="cursor:pointer;pointer-events:stroke"><title>${RN[r.type] || r.type}${r.label ? ' · ' + esc(r.label) : ''}</title></path>`;
  }
  let mini = '';
  for (const n of ns) {
    const p = pos[n.id], k = kindOf(n), st = S.states && S.states[n.id] || '', c = COLORS[k] || 'var(--muted)';
    mini += `<rect x="${p.x}" y="${p.y}" width="${W}" height="${H}" rx="6" fill="${c}" opacity="0.55"/>`;
    svg += `<g class="node ${st} ${S.sel === n.id ? 'sel' : ''}" data-act="node" data-id="${esc(n.id)}" transform="translate(${p.x},${p.y})"><rect width="${W}" height="${H}" rx="9" fill="var(--surface)" stroke="${c}"/><text x="9" y="15" style="fill:${c};font-size:10.5px">${KN[k] || k}${st ? ' · ' + ({ withdrawn: '已撤回', collapsed: '失去依据', weakened: '被削弱' }[st] || '') : ''}</text>`;
    wrapText(n.title || '', 13).forEach((l, i) => { svg += `<text x="9" y="${30 + i * 13}">${esc(l)}</text>`; });
    svg += `</g>`;
  }
  svg += '</svg>';
  const sel = ns.find((n) => n.id === S.sel);
  const prop = S.prop && S.disabled.size ? `<div class="card tight"><h3>撤回推演</h3><div class="small">撤回 <b>${[...S.disabled].map(esc).join('、')}</b>：失去依据 <b class="err">${S.prop.affected.filter((a) => a.state === 'collapsed').length}</b> 个，被削弱 <b>${S.prop.affected.filter((a) => a.state === 'weakened').length}</b> 个。</div><div class="chips">${S.prop.affected.map((a) => `<span class="pill">${esc(a.title)}</span>`).join('')}</div></div>` : '';
  return `
    <div class="legend">${Object.keys(COLORS).filter((k) => k !== 'model').map((k) => `<span><i style="background:${COLORS[k]}"></i>${KN[k]}</span>`).join('')}<span>实线支撑 · 虚线对照 · 点内容看原文</span></div>
    ${S.zoom === 0 ? overviewCard(d) : ''}
    ${prop}
    <div class="graph-tools"><button class="btn small" data-act="graph-zoom" data-dir="-1" title="缩小">−</button><button class="btn small" data-act="graph-fit">适应窗口</button><button class="btn small" data-act="graph-zoom" data-dir="1" title="放大">＋</button><span class="small mut">${ns.length} 个内容 · 可拖动缩略图定位</span></div>
    <div class="graph-wrap" id="graphScroll"><div class="graph-inner" style="transform:scale(${S.graphScale});transform-origin:0 0">${svg}</div></div>
    ${ns.length > 12 ? `<div class="minimap" data-act="graph-mini" title="点击定位"><svg viewBox="0 0 ${width} ${Math.max(120, maxH)}" preserveAspectRatio="xMidYMid meet">${mini}</svg><span>缩略导航</span></div>` : ''}
    ${sel ? nodeDetail(d, sel) : '<div class="empty">点一条内容，看它说了什么、依据在哪一段。</div>'}`;
}
function overviewCard(d) {
  const c = d.doc.claims || [];
  const th = c.find((x) => x.kind === 'thesis');
  const co = c.filter((x) => x.kind === 'conclusion');
  const as = c.filter((x) => x.kind === 'assumption');
  return `<div class="card"><h3>30 秒鸟瞰</h3><div class="big">${th ? `文章主张：<b style="color:var(--thesis)">${esc(th.title)}</b>。` : ''}${co.length ? '它推出：' + co.slice(0, 3).map((x) => `<b style="color:var(--conclusion)">${esc(x.title)}</b>`).join('；') + '。' : ''}${as.length ? '前提是：' + as.map((x) => `<b style="color:var(--assumption)">${esc(x.title.replace(/^前提：/, ''))}</b>`).join('、') + '。' : ''}</div><div class="mut small" style="margin-top:8px">${(d.doc.concepts || []).length} 个概念 · ${c.length} 个主张 · ${(d.doc.evidence || []).length} 条证据 · ${(d.doc.relations || []).length} 条关系</div></div>`;
}
function nodeDetail(d, n) {
  const rels = (d.doc.relations || []).filter((r) => r.from === n.id || r.to === n.id);
  const name = (id) => (allNodes(d).find((x) => x.id === id) || { title: id }).title;
  const withdrawn = S.disabled.has(n.id);
  return `<div class="card"><h3>${KN[kindOf(n)] || kindOf(n)}</h3><div class="big">${esc(n.title)}</div>${n.summary ? `<div class="mut small" style="margin-top:4px">${esc(n.summary)}</div>` : ''}<div class="small" style="margin-top:10px">${pageBadge(n.src?.para)}原文：<mark>${esc(n.src?.quote || '')}</mark></div>${rels.length ? `<div class="small mut" style="margin-top:8px">${rels.map((r) => `${esc(name(r.from))} —${RN[r.type] || r.type}→ ${esc(name(r.to))}${r.label ? '（' + esc(r.label) + '）' : ''}`).join('<br>')}</div>` : ''}<div class="row" style="margin-top:12px"><button class="btn small" data-act="toggle-node" data-id="${esc(n.id)}">${withdrawn ? '恢复这条内容' : '撤回这条内容，看看谁会塌'}</button><button class="btn small ghost" data-act="followup" data-id="${esc(n.id)}" data-q="withdraw">撤回推演</button><button class="btn small ghost" data-act="followup" data-id="${esc(n.id)}" data-q="evidence">原文依据</button><button class="btn small ghost" data-act="followup" data-id="${esc(n.id)}" data-q="premises">隐含前提</button><button class="btn small ghost" data-act="followup" data-id="${esc(n.id)}" data-q="free">自定义追问</button></div></div>`;
}

/* ── paper view (basic; expanded by paper mode issue) ───── */
function pageNum(pid) { const p = paraOf(pid); return p && Number(p.page) > 0 ? Number(p.page) : null; }
function pageRef(pid, id) {
  return `<button class="pagebadge badge-link" data-act="select-node" data-id="${esc(id || '')}" title="回到原文">${esc(pageLabel(pid))}</button>`;
}
function paperOf(d) {
  if (d.paper && d.paper.problem !== undefined) return d.paper;
  const c = d.doc.claims || [];
  const one = (n) => ({ id: n.id, title: n.title || '', para: n.src?.para || '', page: pageNum(n.src?.para), quote: n.src?.quote || '' });
  const th = c.find((x) => x.kind === 'thesis');
  const co = c.filter((x) => x.kind === 'conclusion');
  return {
    problem: th ? one(th) : null,
    contributions: co.slice(0, 3).map(one),
    method: (d.doc.methods || []).map((m) => ({ id: m.id, title: m.title, summary: m.summary, para: m.src?.para, page: pageNum(m.src?.para), quote: m.src?.quote })),
    results: (d.doc.results || []).map((r) => ({ id: r.id, method: r.method, dataset: r.dataset, metric: r.metric, value: r.value, para: r.src?.para, page: pageNum(r.src?.para), quote: r.src?.quote })),
    assumptions: c.filter((x) => x.kind === 'assumption').map(one),
    limitations: (d.doc.limitations || []).map((l) => ({ id: l.id, title: l.title, para: l.src?.para, page: pageNum(l.src?.para), quote: l.src?.quote })),
  };
}
function resultBest(rows) {
  const groups = {};
  rows.forEach((r) => { if (Number.isFinite(parseFloat(String(r.value).replace(/[^0-9.-]/g, '')))) (groups[`${r.dataset}|${r.metric}`] = groups[`${r.dataset}|${r.metric}`] || []).push(r); });
  const best = {};
  Object.values(groups).forEach((g) => {
    if (g.length < 2) return;
    const lower = /成本|延迟|耗时|下降|错误/.test(g[0].metric || '');
    const pick = g.map((r) => ({ r, n: parseFloat(String(r.value).replace(/[^0-9.-]/g, '')) })).sort((a, b) => lower ? a.n - b.n : b.n - a.n)[0];
    best[pick.r.id] = true;
  });
  return best;
}
function resultTable(rows, caption) {
  if (!rows.length) return '';
  const best = resultBest(rows);
  return `<div class="card"><h3>${esc(caption)}</h3><div style="overflow:auto"><table class="result-table"><tr><th>方法 / 变体</th><th>数据集</th><th>指标</th><th>数值</th><th>原文</th></tr>${rows.map((r) => `<tr class="${best[r.id] ? 'best' : ''}" data-act="select-node" data-id="${esc(r.id)}"><td>${esc(r.method)}</td><td>${esc(r.dataset)}</td><td class="mut">${esc(r.metric)}</td><td class="num">${esc(r.value)}</td><td>${pageRef(r.para, r.id)}</td></tr>`).join('')}</table></div><div class="small mut" style="margin-top:6px">${best && Object.keys(best).length ? '浅色行是该组最优值。' : '表格只收录原文里逐字出现的数字。'}</div></div>`;
}
function viewPaper(d) {
  const p = paperOf(d);
  const main = (p.results || []).filter((r) => r.dataset !== '消融');
  const ablation = (p.results || []).filter((r) => r.dataset === '消融');
  const prop = S.prop && S.disabled.size ? `<div class="card tight"><h3>假设推演</h3><div class="small">撤回 <b>${[...S.disabled].map(esc).join('、')}</b>：失去依据 <b class="err">${S.prop.affected.filter((a) => a.state === 'collapsed').length}</b> 个，被削弱 <b>${S.prop.affected.filter((a) => a.state === 'weakened').length}</b> 个。</div><div class="chips">${S.prop.affected.map((a) => `<span class="pill">${esc(a.title)}</span>`).join('')}</div></div>` : '';
  const contributions = (p.contributions || []).slice(0, 3);
  return `
    <div class="card"><h3>一页纸</h3><div class="paper-kicker">核心命题</div><div class="lead">${esc(p.problem ? p.problem.title : docTitle(d))}</div>${p.problem ? `<div class="small" style="margin-top:8px">${pageRef(p.problem.para, p.problem.id)}<span class="mut">原文：</span>${esc(p.problem.quote || '')}</div>` : ''}
      <div class="paper-kicker" style="margin-top:16px">关键贡献</div>${contributions.length ? `<ol class="contrib">${contributions.map((c) => `<li data-act="select-node" data-id="${esc(c.id)}">${esc(c.title)} ${pageRef(c.para, c.id)}</li>`).join('')}</ol>` : '<div class="empty">没有提取到关键贡献。</div>'}</div>
    <div class="card"><h3>方法流程</h3>${(p.method || []).length ? `<div class="flow">${p.method.slice(0, 8).map((m, i) => `<div class="flow-step"><div class="flow-num">${i + 1}</div><div class="flow-title ${S.openStep === m.id ? 'open' : ''}" role="button" tabindex="0" data-act="paper-step" data-id="${esc(m.id)}">${esc(m.title)} ${pageRef(m.para, m.id)}</div>${S.openStep === m.id ? `<div class="flow-sum">${esc(m.summary || '')}</div>` : ''}</div>`).join('<div class="flow-arrow">→</div>')}</div><div class="small mut" style="margin-top:8px">点一步展开说明，并在左侧定位原文。</div>` : '<div class="empty">这篇文档没有单独标注方法步骤。</div>'}</div>
    ${resultTable(main, '实验结果')}
    ${resultTable(ablation, '消融实验')}
    ${prop}
    <div class="card"><h3>假设与边界</h3>${(p.assumptions || []).length ? (p.assumptions || []).map((a) => `<div class="item"><div>${esc(a.title)} ${pageRef(a.para, a.id)}</div><button class="btn small ghost" data-act="toggle-node" data-id="${esc(a.id)}" style="margin-top:4px">若此假设不成立</button></div>`).join('') : '<div class="empty">作者没有显式写出假设。</div>'}<div class="paper-kicker" style="margin-top:14px">作者自述局限</div>${(p.limitations || []).length ? (p.limitations || []).map((l) => `<div class="item" data-act="select-node" data-id="${esc(l.id)}">${esc(l.title)} ${pageRef(l.para, l.id)}</div>`).join('') : '<div class="empty">没有单独标注局限。</div>'}</div>`;
}

/* ── guided view (basic; incremental snapshots arrive later) ─ */
function paraNodes(d, n) { const pid = paras(d)[n - 1]?.id; return pid ? allNodes(d).filter((x) => x.src && x.src.para === pid) : []; }
function relationLabel(d, n) {
  const cur = paraNodes(d, n);
  if (!cur.length) return '展开说明';
  if (cur.some((x) => kindOf(x) === 'evidence')) return '补充证据';
  if (cur.some((x) => kindOf(x) === 'assumption')) return '引入主题';
  const pids = new Set(paras(d).slice(0, n - 1).map((p) => p.id));
  const rels = d.doc.relations || [];
  const ids = new Set(cur.map((x) => x.id));
  if (rels.some((r) => (r.type === 'contrasts' || r.type === 'refutes') && (ids.has(r.from) || ids.has(r.to)))) return '提出转折';
  if (cur.some((x) => kindOf(x) === 'conclusion')) return '总结收束';
  if (cur.some((x) => kindOf(x) === 'thesis')) return '展开说明';
  return '展开说明';
}
function viewGuidedFallback(d) {
  const ps = paras(d); const n = clamp(S.para, 1, Math.max(1, ps.length)); const p = ps[n - 1];
  const cur = paraNodes(d, n).slice(0, 3);
  const more = Math.max(0, paraNodes(d, n).length - 3);
  const rel = relationLabel(d, n);
  return `
    <div class="card tight"><div class="row"><span class="small mut">第 ${n} / ${ps.length} 段</span><span class="grow"></span><span class="pill">${esc(rel)}</span></div><div class="progress-line"><i style="width:${ps.length ? Math.round(n / ps.length * 100) : 0}%"></i></div><div class="row"><button class="btn small" data-act="prev" ${n <= 1 ? 'disabled' : ''}>${icon('left')} 上一段</button><button class="btn small primary" data-act="next" ${n >= ps.length ? 'disabled' : ''}>下一段 ${icon('right')}</button></div></div>
    <div class="card"><h3>这一段</h3><div class="big" style="font-size:15px;color:var(--muted)">${esc(p ? p.text.slice(0, 140) : '')}${p && p.text.length > 140 ? '…' : ''}</div>${cur.length ? `<div style="margin-top:12px">${cur.map((x) => `<div class="item" data-act="select-node" data-id="${esc(x.id)}"><span class="k" style="background:${COLORS[kindOf(x)] || 'var(--muted)'}">${KN[kindOf(x)] || kindOf(x)}</span>${esc(x.title)}</div>`).join('')}</div>` : '<div class="empty">这一段是过渡或铺垫，没有新增核心内容。</div>'}${more ? `<div class="small mut" style="margin-top:8px">还有 ${more} 项，继续读就会看到。</div>` : ''}</div>
    <div class="card tight"><div class="small mut">读法</div><div class="small">按 <kbd>j</kbd> / <kbd>Space</kbd> 往下，按 <kbd>k</kbd> 往回。右侧只保留你已经读到的部分。</div></div>`;
}
function pagesFromParas(ps) {
  const m = new Map();
  for (const p of ps || []) { const pg = Number(p.page); if (pg > 0) m.set(pg, (m.get(pg) ? m.get(pg) + '\n\n' : '') + (p.text || '')); }
  return [...m.entries()].map(([page, text]) => ({ page, text }));
}
function readStepNodes(step) {
  const d = step && step.doc; if (!d) return [];
  return [...(d.concepts || []), ...(d.claims || []), ...(d.evidence || []), ...(d.methods || []), ...(d.results || []), ...(d.limitations || []), ...(d.models || [])];
}
function readProgressCard(n, total, rel, ps) {
  return `<div class="card tight"><div class="row"><span class="small mut">第 ${n} / ${total} 段${ps[n - 1]?.page ? ` · p.${ps[n - 1].page}` : ''}</span><span class="grow"></span><span class="pill">${esc(rel || '正在理解')}</span></div><div class="progress-line"><i style="width:${total ? Math.round(n / total * 100) : 0}%"></i></div><div class="row"><button class="btn small" data-act="prev" ${n <= 1 ? 'disabled' : ''}>${icon('left')} 上一段</button><button class="btn small primary" data-act="next" ${n >= total ? 'disabled' : ''}>下一段 ${icon('right')}</button></div></div>`;
}
async function startRead(d) {
  if (!d || S.readSession || S.readLoading) return;
  if (!(S.scene === 'guided' || S.view === 'guided')) return;
  S.readLoading = true; S.readError = null; S.readSteps = {}; S.readStep = null; S.readProgress = 1; S.readPrefetch = {};
  const token = ++S.readToken;
  render();
  try {
    const pages = pagesFromParas(d.paragraphs || []);
    const text = d.text || (d.paragraphs || []).map((p) => p.text).join('\n\n');
    const r = await api('/api/read/open', { text, pages, title: docTitle(d) });
    if (token !== S.readToken) return;
    S.readSession = { id: r.session, title: r.title, total: (r.paragraphs || []).length };
    S.readSteps = {};
    if (r.step) S.readSteps[r.step.para] = r.step;
    S.readLoading = false;
    if (S.para > 1) await loadReadStep(S.para, { silent: true });
    else { S.readStep = r.step || null; S.readProgress = 1; refresh(); prefetchRead(2); }
  } catch (e) {
    if (token !== S.readToken) return;
    S.readLoading = false; S.readError = e.message; render();
    setToast(e.message + (e.hint ? ' ' + e.hint : ''));
  }
}
async function loadReadStep(n, opts = {}) {
  const s = S.readSession; if (!s) return;
  const total = paras().length; n = clamp(n, 1, Math.max(1, total));
  if (S.readSteps[n]) {
    S.readStep = S.readSteps[n]; S.readLoading = false; S.readError = null;
    S.readProgress = Math.max(S.readProgress, n); refresh();
    if (!opts.silent) requestAnimationFrame(() => scrollPara(n));
    prefetchRead(n + 1);
    return;
  }
  const token = ++S.readToken;
  S.readLoading = true; S.readError = null; S.readStep = null; render();
  try {
    const review = n < S.readProgress;
    const r = review ? await api('/api/read/snapshot', { session: s.id, para: n })
                     : await api('/api/read/step', { session: s.id, para: n });
    if (token !== S.readToken || S.para !== n) return;
    const step = r.step || r;
    S.readSteps[n] = step; S.readStep = step; S.readLoading = false;
    S.readProgress = Math.max(S.readProgress, n);
    refresh();
    if (!opts.silent) requestAnimationFrame(() => scrollPara(n));
    prefetchRead(n + 1);
  } catch (e) {
    if (token !== S.readToken) return;
    S.readLoading = false; S.readError = e.message; render();
    if (!opts.silent) setToast(e.message + (e.hint ? ' ' + e.hint : ''));
  }
}
function prefetchRead(n) {
  const s = S.readSession; if (!s || n < 1 || n > paras().length || S.readSteps[n] || S.readPrefetch[n]) return;
  S.readPrefetch[n] = true;
  api('/api/read/step', { session: s.id, para: n })
    .then((r) => { const st = r.step || r; if (st && st.para === n) S.readSteps[n] = st; })
    .catch(() => {})
    .finally(() => { delete S.readPrefetch[n]; });
}
function selectReadNode(id) {
  const step = S.readStep; if (!step) return;
  const n = readStepNodes(step).find((x) => x.id === id); if (!n) return;
  S.sel = id;
  if (n.src) {
    S.highlight = { para: n.src.para, quote: n.src.quote || '' };
    const idx = paras().findIndex((p) => p.id === n.src.para);
    if (idx >= 0) S.para = idx + 1;
  }
  refresh();
  requestAnimationFrame(() => { const el = document.querySelector('.para.hl') || document.querySelector('.para.current'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); });
}
function viewGuided(d) {
  const ps = paras(d); const total = Math.max(1, ps.length); const n = clamp(S.para, 1, total);
  if (!S.readSession) {
    if (S.readLoading) return readProgressCard(n, total, '正在准备', ps) + '<div class="card"><h3>正在准备逐段伴读</h3><div class="skeleton"></div><div class="skeleton" style="width:62%"></div><div class="small mut">切分段落并理解第一段…</div></div>';
    if (S.readError) return readProgressCard(n, total, '暂时不可用', ps) + `<div class="card"><h3>这一段没能准备好</h3><div class="small">${esc(S.readError)}</div><div class="row" style="margin-top:10px"><button class="btn small" data-act="read-retry">重试</button></div></div>`;
    return viewGuidedFallback(d);
  }
  const step = S.readStep && S.readStep.para === n ? S.readStep : null;
  if (!step) {
    if (!S.readLoading && !S.readError) setTimeout(() => loadReadStep(n), 0);
    return readProgressCard(n, total, '正在理解', ps) + '<div class="card"><h3>正在理解这一段…</h3><div class="skeleton"></div><div class="skeleton" style="width:74%"></div><div class="small mut">左侧原文可以先继续读，画布马上跟上。</div></div>';
  }
  const review = n < S.readProgress;
  const added = [...new Map((step.delta?.added_nodes || []).map((x) => [x.title, x])).values()];
  const visible = added.slice(0, 3);
  const more = Math.max(0, added.length - visible.length);
  const nodeById = new Map(readStepNodes(step.doc).map((x) => [x.id, x]));
  const conflicts = step.delta?.conflicts || [];
  const doc = step.doc || {};
  const counts = [['论点', (doc.claims || []).length], ['证据', (doc.evidence || []).length], ['概念', (doc.concepts || []).length], ['关系', (doc.relations || []).length]];
  return `
    ${readProgressCard(n, total, step.relation_to_prev, ps)}
    ${review ? `<div class="card tight review-bar"><span>正在回看第 ${n} 段</span><button class="btn small" data-act="read-current">回到当前进度（第 ${S.readProgress} 段）</button></div>` : ''}
    <div class="card"><h3>本段一句话</h3><div class="lead" style="font-size:15.5px">${esc(step.explain || '')}</div><div class="chips"><span class="pill">${esc(step.relation_to_prev || '')}</span>${conflicts.length ? `<span class="pill" style="color:var(--bad)">提出反例 / 转折</span>` : ''}</div></div>
    <div class="card"><h3>本段新增</h3>${visible.length ? visible.map((x) => { const node = nodeById.get(x.id); return `<div class="item new" data-act="read-node" data-id="${esc(x.id)}"><span class="k" style="background:${COLORS[x.kind] || 'var(--muted)'}">${KN[x.kind] || x.kind}</span>${esc(x.title)}${node && node.src ? ` <span class="pagebadge">${esc(pageLabel(node.src.para))}</span>` : ''}</div>`; }).join('') : '<div class="empty">这一段没有新增核心内容，是过渡或铺垫。</div>'}${more ? `<div class="small mut" style="margin-top:8px">还有 ${more} 项，继续读就会看到。</div>` : ''}</div>
    <div class="card tight"><h3>已读到</h3><div class="chips">${counts.map(([k, v]) => `<span class="pill">${k} ${v}</span>`).join('')}</div><div class="small mut" style="margin-top:6px">右侧只保留到第 ${n} 段为止的结构。按 <kbd>j</kbd> / <kbd>Space</kbd> 继续。</div></div>`;
}

/* ── conversation view ───────────────────────────────────── */
function chatCounts(diff) {
  const ns = diff?.added_nodes || [];
  const k = (kind) => ns.filter((n) => n.kind === kind).length;
  return [['论点', k('thesis') + k('assumption') + k('conclusion')], ['证据', k('evidence')], ['概念', k('concept')], ['关系', (diff?.added_relations || []).length]];
}
function viewChat(d) {
  const ps = paras(d);
  const msgs = S.sessionTurns.map((m) => {
    if (m.role === 'user') return `<div class="chat-msg user">${esc(m.text)}</div>`;
    if (m.error) return `<div class="chat-msg system chat-error"><div class="small"><b>这一轮没有生效</b></div><div class="small mut">${esc(m.error)}</div></div>`;
    const active = S.sessionViewTurn === m.turn;
    return `<div class="chat-msg system ${active ? 'active' : ''}" data-act="session-view" data-turn="${m.turn}"><div class="chat-explain">${esc(m.explain || '')}</div><div class="chips">${chatCounts(m.diff).map(([k, v]) => `<span class="pill">${k} ${v}</span>`).join('')}<span class="pill">第 ${m.turn} 轮</span></div></div>`;
  }).join('');
  return `
    <div class="chat-shell">
      <div class="chat-head"><h2>对话阅读</h2><div class="src-meta">一段一段输入，右侧结构随对话生长</div></div>
      <div class="chat-scroll" id="chatScroll">
        ${S.sessionTurns.length ? msgs : '<div class="chat-empty"><b>从第一段开始。</b><div class="small mut" style="margin-top:6px">粘贴文章片段、笔记或会议纪要。每发送一次，右侧只增加这一轮带来的变化。</div></div>'}
        ${S.sessionPending ? '<div class="chat-msg system pending"><span class="spin-mini"></span> 正在增量理解并合并…</div>' : ''}
      </div>
      <div class="chat-compose">
        <textarea id="chatInput" rows="2" placeholder="输入或粘贴一段文字…（Enter 发送，Shift+Enter 换行）"></textarea>
        <button class="btn primary" data-act="session-send" ${S.sessionPending ? 'disabled' : ''}>发送</button>
      </div>
      <details class="chat-source" ${S.highlight ? 'open' : ''}><summary>累计原文 · ${ps.length} 段</summary><div class="chat-source-body">${ps.map((p, i) => {
        const active = S.highlight && S.highlight.para === p.id;
        return `<div class="para ${p.heading ? 'h' : ''} ${active ? 'hl' : ''}" data-act="para" data-n="${i + 1}" data-para="${esc(p.id)}" data-para-n="${i + 1}">${p.page ? `<span class="pagebadge">p.${esc(p.page)}</span>` : ''}${paraHTML(p)}</div>`;
      }).join('')}</div></details>
    </div>`;
}
function scrollChatBottom() { const el = $('#chatScroll'); if (el) el.scrollTop = el.scrollHeight; }
async function startConversation() {
  if (S.sessionBusy) return;
  S.sessionBusy = true;
  try {
    const r = await api('/api/session', { title: '未命名对话' });
    const id = `session-${r.session}`;
    const d = { id, title: r.title || '未命名对话', scene: 'session', sample: false, session: true, sid: r.session,
      text: r.text || '', paragraphs: r.paragraphs || [], edsl: r.edsl || '', doc: r.doc || {}, gate: r.gate || { ok: true, stats: {} }, turns: [] };
    S.docs.set(id, d);
    await openDoc(id, { scene: 'session', view: 'conversation' });
    requestAnimationFrame(() => { const i = $('#chatInput'); if (i) i.focus(); });
  } catch (e) { setToast(e.message + (e.hint ? ' ' + e.hint : '')); }
  finally { S.sessionBusy = false; }
}
async function sendSession() {
  const d = doc(); const input = $('#chatInput');
  if (!d || !d.session || !input || S.sessionPending) return;
  const text = input.value.trim(); if (!text) return;
  input.value = '';
  S.sessionTurns.push({ role: 'user', text });
  S.sessionPending = true; S.sessionViewTurn = null;
  render(); scrollChatBottom();
  try {
    const r = await api('/api/session/append', { id: d.sid, text });
    d.text = r.text; d.paragraphs = r.paragraphs; d.edsl = r.edsl; d.doc = r.doc; d.gate = r.gate;
    if (r.title) d.title = r.title;
    S.sessionTurns.push({ role: 'system', turn: r.turn, explain: r.explain, diff: r.diff,
      snapshot: { turn: r.turn, explain: r.explain, diff: r.diff, doc: r.doc, edsl: r.edsl, gate: r.gate, text: r.text } });
    S.sessionPending = false;
    d.turns = S.sessionTurns;
    S.lastDebug = { mode: r.mode || 'offline', elapsed: null, chars: d.text.length, attempts: 0, notes: r.notes || [] };
    refresh(); scrollChatBottom();
  } catch (e) {
    S.sessionPending = false;
    S.sessionTurns.push({ role: 'system', error: e.message + (e.hint ? ' ' + e.hint : '') });
    refresh(); scrollChatBottom();
    setToast(e.message + (e.hint ? ' ' + e.hint : ''));
  }
  requestAnimationFrame(() => { const i = $('#chatInput'); if (i) i.focus(); });
}
async function undoSession() {
  const d = doc(); if (!d || !d.session || S.sessionPending) return;
  const last = S.sessionTurns[S.sessionTurns.length - 1];
  if (last && last.role === 'system' && last.error) {
    S.sessionTurns.pop();
    if (S.sessionTurns.length && S.sessionTurns[S.sessionTurns.length - 1].role === 'user') S.sessionTurns.pop();
    S.sessionViewTurn = null; d.turns = S.sessionTurns; refresh(); scrollChatBottom(); return;
  }
  try {
    const r = await api('/api/session/undo', { id: d.sid });
    d.text = r.text; d.paragraphs = r.paragraphs; d.edsl = r.edsl; d.doc = r.doc; d.gate = r.gate;
    while (S.sessionTurns.length && S.sessionTurns[S.sessionTurns.length - 1].role === 'system') S.sessionTurns.pop();
    while (S.sessionTurns.length && S.sessionTurns[S.sessionTurns.length - 1].role === 'user') S.sessionTurns.pop();
    S.sessionViewTurn = null;
    d.turns = S.sessionTurns;
    refresh(); scrollChatBottom();
    setToast('已撤回上一轮。');
  } catch (e) { setToast(e.message + (e.hint ? ' ' + e.hint : '')); }
}
function viewConversation(d) {
  const sys = S.sessionTurns.filter((m) => m.role === 'system' && m.snapshot);
  const viewed = S.sessionViewTurn != null ? sys.find((m) => m.turn === S.sessionViewTurn) : null;
  const latest = sys[sys.length - 1];
  const src = viewed ? viewed.snapshot : latest ? latest.snapshot : null;
  if (!src) {
    return `<div class="card"><h3>对话布局</h3><div class="big" style="font-size:15px;color:var(--muted)">在左侧输入第一段，右侧会随着每一轮增量生长。</div><div class="small mut" style="margin-top:8px">每一轮只增加本段带来的论点、证据与关系；旧内容保持稳定。</div></div>`;
  }
  const delta = src.diff || {};
  const docData = src.doc || d.doc || {};
  const added = delta.added_nodes || [];
  const changed = delta.changed_nodes || [];
  const conflicts = delta.conflicts || [];
  const addedIds = new Set(added.map((x) => x.id));
  const changedIds = new Set(changed.map((x) => x.id));
  const conflictIds = new Set(conflicts.flatMap((r) => [r.from, r.to]));
  const nodes = [...(docData.claims || []), ...(docData.evidence || []), ...(docData.concepts || []), ...(docData.methods || []), ...(docData.results || []), ...(docData.limitations || [])];
  const tag = (x) => addedIds.has(x.id) ? 'delta-new' : changedIds.has(x.id) ? 'delta-changed' : conflictIds.has(x.id) ? 'delta-conflict' : '';
  return `
    ${viewed ? `<div class="card tight review-bar"><span>正在回看第 ${viewed.turn} 轮</span><button class="btn small" data-act="session-current">回到当前</button></div>` : ''}
    <div class="card"><h3>${viewed ? '这一轮' : '最近一轮'}的结构变化</h3><div class="lead" style="font-size:15px">${esc(src.explain || '')}</div><div class="chips">${chatCounts(delta).map(([k, v]) => `<span class="pill">${k} ${v}</span>`).join('')}${conflicts.length ? '<span class="pill" style="color:var(--bad)">有冲突 / 反驳</span>' : ''}</div></div>
    <div class="card"><h3>本轮新增与变更</h3>${added.length || changed.length || conflicts.length ? [
      ...added.slice(0, 8).map((x) => `<div class="item ${tag(x)}" data-act="select-node" data-id="${esc(x.id)}"><span class="k" style="background:${COLORS[x.kind] || 'var(--muted)'}">${KN[x.kind] || x.kind || '内容'}</span>${esc(x.title)}</div>`),
      ...changed.slice(0, 4).map((x) => `<div class="item delta-changed" data-act="select-node" data-id="${esc(x.id)}"><span class="k" style="background:var(--accent)">变更</span>${esc(x.new_title || x.id)}</div>`),
      ...conflicts.map((r) => `<div class="item delta-conflict"><span class="k" style="background:var(--bad)">冲突</span>${esc(r.from)} ${r.type === 'refutes' ? '反驳' : '对照'} ${esc(r.to)}</div>`),
    ].join('') : '<div class="empty">这一轮没有新增内容。</div>'}</div>
    <div class="card"><h3>当前结构</h3>${nodes.length ? nodes.slice(0, 24).map((x) => `<div class="item ${tag(x)}" data-act="select-node" data-id="${esc(x.id)}"><span class="k" style="background:${COLORS[kindOf(x)] || 'var(--muted)'}">${KN[kindOf(x)] || kindOf(x)}</span>${esc(x.title)}</div>`).join('') : '<div class="empty">还没有内容。</div>'}<div class="row" style="margin-top:10px"><button class="btn small" data-act="set-view" data-view="arguments">查看论证图</button>${S.sessionTurns.length && !viewed ? '<button class="btn small ghost" data-act="session-undo">撤回上一轮</button>' : ''}</div></div>`;
}

/* ── compare view ────────────────────────────────────────── */
function viewCompare(d) {
  const list = [...S.docs.values()].filter((x) => x.doc && !x.session);
  const opts = (sel) => list.map((s) => `<option value="${esc(s.id)}" ${s.id === sel ? 'selected' : ''}>${esc(docTitle(s))}</option>`).join('');
  const a = S.compareA || S.docId, b = S.compareB || (S.docId === 'monolith-first' ? 'services-first' : 'monolith-first');
  const key = `${a}|${b}|${S.compareMode}`;
  if (!S.diffResult && !S.diffLoading && S.diffError !== key) setTimeout(() => loadDiff(a, b), 0);
  let out = '';
  if (S.diffLoading) out = `<div class="card"><div class="skeleton"></div><div class="skeleton" style="width:70%"></div></div>`;
  else if (S.diffResult) out = diffResultHTML(S.diffResult);
  return `<div class="card tight"><div class="row"><select class="field" id="dA" style="width:auto;flex:1">${opts(a)}</select><span class="mut small">vs</span><select class="field" id="dB" style="width:auto;flex:1">${opts(b)}</select><select class="field" id="diffMode" style="width:auto"><option value="content" ${S.compareMode === 'content' ? 'selected' : ''}>内容对照</option><option value="version" ${S.compareMode === 'version' ? 'selected' : ''}>版本差异</option></select><button class="btn small" data-act="diff-run">对比</button></div></div>${out}`;
}
function diffResultHTML(r) {
  const one = (x) => `<div class="item"><span class="k" style="background:${COLORS[x.kind] || 'var(--muted)'}">${KN[x.kind] || x.kind}</span>${esc(x.title)}</div>`;
  const list = (xs, f) => (xs && xs.length ? xs.map(f).join('') : '<div class="empty">（无）</div>');
  const pair = (x, c) => `<div class="item" style="border-left:3px solid ${c}"><div>A：${esc(x.a.title)}</div><div>B：${esc(x.b.title)}</div><div class="mut small">相似度 ${x.score}</div></div>`;
  const s = r.summary || {};
  const ver = r.version ? `<div class="card"><h3>版本差异</h3><div class="big">新增 <b style="color:var(--conclusion)">${(r.version.added_nodes || []).length}</b> · 删除 <b>${(r.version.removed_nodes || []).length}</b> · 变更 <b>${(r.version.changed_nodes || []).length}</b> · 新关系 ${(r.version.added_relations || []).length}</div>${(r.version.added_nodes || []).map((x) => `<div class="item delta-new"><span class="k" style="background:var(--conclusion)">新增</span>${esc(x.title)}</div>`).join('')}${(r.version.changed_nodes || []).map((x) => `<div class="item delta-changed"><span class="k" style="background:var(--accent)">变更</span>${esc(x.new_title || x.id)}</div>`).join('')}${(r.version.added_relations || []).filter((x) => x.type === 'refutes' || x.type === 'contrasts').map((x) => `<div class="item delta-conflict"><span class="k" style="background:var(--bad)">冲突</span>${esc(x.from)} → ${esc(x.to)}</div>`).join('')}</div>` : '';
  return `${ver}<div class="card"><div class="big">共同概念 <b>${s.common_concepts || 0}</b> · 一致 <b style="color:var(--conclusion)">${s.agreements || 0}</b> · 冲突 <b class="err">${s.conflicts || 0}</b> · A 独有 ${s.only_a || 0} · B 独有 ${s.only_b || 0}</div></div>
    <div class="row"><div class="col card"><h3>只在 A：${esc(r.a?.title || '')}</h3>${list(r.only_a, one)}<h3 style="margin-top:12px">A 内部张力</h3>${list(r.tensions_a, (t) => `<div class="small mut">${esc(t.from)} ⟷ ${esc(t.to)} ${esc(t.label || '')}</div>`)}</div>
    <div class="col card"><h3>共同概念</h3>${list(r.common_concepts, (x) => `<div class="item">${esc(x.a.title)}${x.a.title !== x.b.title ? ' ≈ ' + esc(x.b.title) : ''}</div>`)}<h3 style="margin-top:12px">冲突 / 对立</h3>${list(r.conflicts, (x) => pair(x, 'var(--bad)'))}</div></div>
    <div class="row"><div class="col card"><h3>一致主张</h3>${list(r.agreements, (x) => pair(x, 'var(--conclusion)'))}</div><div class="col card"><h3>只在 B：${esc(r.b?.title || '')}</h3>${list(r.only_b, one)}</div></div>`;
}
async function loadDiff(a, b) {
  S.diffLoading = true; S.diffKey = `${a}|${b}`; render();
  try {
    await Promise.all([ensureDoc(a), ensureDoc(b)]);
    const r = await api('/api/diff', { a: refOf(S.docs.get(a)), b: refOf(S.docs.get(b)), kind: S.compareMode });
    S.diffResult = r;
  } catch (e) { setToast(e.message); S.diffResult = null; S.diffError = S.diffKey; }
  S.diffLoading = false; render();
}

/* ── matrix / sandbox ────────────────────────────────────── */
function viewMatrix(d) {
  const all = allNodes(d), get = (id) => all.find((n) => n.id === id);
  const rs = (d.doc.relations || []).filter((r) => r.type === 'contrasts' || r.type === 'refutes');
  const cell = (n) => n ? `<span class="k" style="background:${COLORS[kindOf(n)] || 'var(--muted)'}">${KN[kindOf(n)] || kindOf(n)}</span><b>${esc(n.title)}</b>${S.zoom > 0 && n.summary ? `<div class="mut small">${esc(n.summary)}</div>` : ''}${S.zoom === 2 ? `<div class="mut small">「${esc(n.src?.quote || '')}」 ${pageBadge(n.src?.para)}</div>` : ''}` : '';
  return `<div class="card"><h3>对照矩阵</h3>${rs.length ? `<div style="overflow:auto"><table><tr><th>一方</th><th>关系</th><th>另一方</th></tr>${rs.map((r) => `<tr><td class="item" data-act="select-node" data-id="${esc(r.from)}">${cell(get(r.from))}</td><td style="white-space:nowrap"><b style="color:${r.type === 'refutes' ? 'var(--bad)' : 'var(--assumption)'}">${RN[r.type]}</b><div class="mut small">${esc(r.label || '')}</div></td><td class="item" data-act="select-node" data-id="${esc(r.to)}">${cell(get(r.to))}</td></tr>`).join('')}</table></div>` : '<div class="empty">这篇文档没有对照或反驳关系。</div>'}</div>`;
}
function exprEval(e, env) {
  if (typeof e === 'number') return e;
  if (typeof e === 'string') return +env[e] || 0;
  const [op, ...a] = e, x = a.map((y) => exprEval(y, env));
  switch (op) {
    case '+': return x.reduce((s, v) => s + v, 0);
    case '*': return x.reduce((s, v) => s * v, 1);
    case '-': return x.length === 1 ? -x[0] : x[0] - x.slice(1).reduce((s, v) => s + v, 0);
    case '/': { const dd = x.slice(1).reduce((s, v) => s * v, 1); return dd === 0 ? 0 : x[0] / dd; }
    case 'min': return Math.min(...x); case 'max': return Math.max(...x); case 'pow': return Math.pow(x[0], x[1]);
    case 'abs': return Math.abs(x[0]); case 'sqrt': return x[0] < 0 ? 0 : Math.sqrt(x[0]); case 'log': return x[0] <= 0 ? 0 : Math.log(x[0]);
    case 'exp': return Math.exp(x[0]); case 'clamp': return Math.max(x[1], Math.min(x[2], x[0])); default: return 0;
  }
}
const fmt = (v) => Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 1 ? v.toFixed(2) : v.toPrecision(3);
function viewSandbox(d) {
  const ms = d.doc.models || [];
  if (!ms.length) return '<div class="card"><div class="empty">这篇文档没有数值机制。可以试试「分布式缓存的一致性权衡」。</div></div>';
  return ms.map((m) => `<div class="card" data-m="${esc(m.id)}"><h3>机制沙盒 · ${esc(m.title)}</h3><div class="row"><div class="col">${m.params.map((p) => `<label class="small" style="display:block;margin:8px 0">${esc(p.name)} <span class="mut">${esc(p.unit)}</span> = <b class="val" id="v-${esc(m.id)}-${esc(p.name)}">${p.default}</b><input type="range" min="${p.min}" max="${p.max}" step="${(p.max - p.min) / 200}" value="${p.default}" data-p="${esc(p.name)}" style="width:100%"></label>`).join('')}</div><div class="col" id="r-${esc(m.id)}"></div></div><svg id="g-${esc(m.id)}" width="100%" height="110"></svg></div>`).join('');
}
function bindSandbox() {
  const d = doc(); if (!d || S.view !== 'sandbox') return;
  (d.doc.models || []).forEach((m) => {
    const box = document.querySelector(`[data-m="${CSS.escape(m.id)}"]`); if (!box) return;
    const run = () => {
      const env = {};
      box.querySelectorAll('input[type=range]').forEach((i) => { env[i.dataset.p] = +i.value; const vEl = document.getElementById('v-' + m.id + '-' + i.dataset.p); if (vEl) vEl.textContent = fmt(+i.value); });
      const out = $('#r-' + m.id);
      if (out) out.innerHTML = m.rules.map((r) => `<div class="item"><div class="mut small">${esc(r.desc)}</div><div style="font-size:21px;font-weight:700;color:var(--conclusion)">${fmt(exprEval(r.expr, env))}</div></div>`).join('');
      const g = $('#g-' + m.id); if (!g || !m.params[0] || !m.rules.length) return;
      const p0 = m.params[0], r0 = m.rules[m.rules.length - 1], pts = [];
      for (let i = 0; i <= 40; i++) { const v = p0.min + (p0.max - p0.min) * i / 40; pts.push([v, exprEval(r0.expr, { ...env, [p0.name]: v })]); }
      const ys = pts.map((p) => p[1]), lo = Math.min(...ys), hi = Math.max(...ys) || 1, w = Math.max(80, g.clientWidth - 30);
      g.innerHTML = `<polyline fill="none" stroke="var(--conclusion)" stroke-width="2" points="${pts.map((p, i) => `${10 + i * w / 40},${100 - (p[1] - lo) / ((hi - lo) || 1) * 82}`).join(' ')}"/><circle r="4.5" fill="var(--assumption)" cx="${10 + ((env[p0.name] - p0.min) / ((p0.max - p0.min) || 1)) * w}" cy="${100 - (exprEval(r0.expr, env) - lo) / ((hi - lo) || 1) * 82}"/>`;
    };
    box.querySelectorAll('input[type=range]').forEach((i) => i.oninput = run);
    run();
  });
}

/* ── timeline / tree (lightweight, refined by layout issue) ─ */
function viewTimeline(d) {
  const ps = paras(d);
  const orders = d.doc.orders || [];
  const orderMap = new Map(orders.map((o) => [o.node, o]));
  const ns = allNodes(d).filter((n) => n.src).sort((a, b) => {
    const oa = orderMap.get(a.id), ob = orderMap.get(b.id);
    if (oa && ob) return oa.order - ob.order;
    if (oa) return -1;
    if (ob) return 1;
    return ps.findIndex((p) => p.id === a.src.para) - ps.findIndex((p) => p.id === b.src.para);
  });
  const limit = S.zoom === 0 ? 6 : S.zoom === 1 ? 24 : 999;
  const visible = ns.slice(0, limit);
  return `<div class="card"><h3>时间线</h3>${orders.length ? '<div class="small mut" style="margin-bottom:8px">按文档声明的 (order ...) 排序</div>' : '<div class="small mut" style="margin-bottom:8px">按原文出现顺序排列</div>'}<div class="timeline">${visible.map((n, i) => { const o = orderMap.get(n.id); return `<div class="tl-item" data-act="select-node" data-id="${esc(n.id)}"><div class="tl-dot" style="background:${COLORS[kindOf(n)] || 'var(--border)'}"></div><div class="tl-body"><div class="tl-time">${o ? esc(o.label || String(o.order)) : pageLabel(n.src?.para)}</div><div class="tl-title"><span class="k" style="background:${COLORS[kindOf(n)] || 'var(--muted)'}">${KN[kindOf(n)] || kindOf(n)}</span>${esc(n.title)}</div><div class="small mut">${pageLabel(n.src?.para)} · ${esc(n.src?.quote || '')}</div></div></div>`; }).join('') || '<div class="empty">没有带原文位置的节点。</div>'}</div>${ns.length > limit ? `<div class="small mut" style="margin-top:8px">还有 ${ns.length - limit} 项，切到「细节」查看。</div>` : ''}</div>`;
}
function viewTree(d) {
  const all = allNodes(d);
  const byId = new Map(all.map((n) => [n.id, n]));
  const levels = new Map((d.doc.structures || []).map((s) => [s.node, s.level]));
  const claims = d.doc.claims || [];
  const roots = claims.filter((c) => c.kind === 'thesis' || c.kind === 'conclusion').slice(0, S.zoom === 0 ? 2 : 8);
  const children = (id) => (d.doc.relations || []).filter((r) => r.to === id && (r.type === 'supports' || r.type === 'depends' || r.type === 'causes')).map((r) => byId.get(r.from)).filter(Boolean);
  const renderNode = (n, depth) => {
    if (!n) return '';
    const kids = depth < (S.zoom === 0 ? 1 : 2) ? children(n.id) : [];
    const lvl = levels.get(n.id);
    return `<div class="tree-node" style="margin-left:${depth * 14}px"><div class="item" data-act="select-node" data-id="${esc(n.id)}"><span class="k" style="background:${COLORS[kindOf(n)] || 'var(--muted)'}">${KN[kindOf(n)] || kindOf(n)}</span>${esc(n.title)}${lvl ? ` <span class="pill">${esc(lvl)}</span>` : ''}</div>${kids.length ? `<div class="tree-children">${kids.map((k) => renderNode(k, depth + 1)).join('')}</div>` : ''}</div>`;
  };
  const roots2 = roots.length ? roots : all.filter((n) => (levels.get(n.id) || '') === 'root');
  return `<div class="card"><h3>层级树</h3>${levels.size ? '<div class="small mut" style="margin-bottom:8px">按 (structure ...) 标注的层级</div>' : '<div class="small mut" style="margin-bottom:8px">由 supports / depends 关系推导</div>'}${roots2.length ? roots2.map((n) => renderNode(n, 0)).join('') : '<div class="empty">没有可展开的主题。</div>'}<div class="mut small" style="margin-top:8px">${d.doc.concepts.length} 个概念 · 点击任意节点回跳原文。</div></div>`;
}

function targetLabel(target) {
  if (!target) return '当前内容';
  if (target.kind === 'node') { const n = allNodes().find((x) => x.id === target.id); return n ? n.title : target.id; }
  const name = (id) => (allNodes().find((x) => x.id === id) || { title: id }).title;
  return `${name(target.from)} → ${name(target.to)}`;
}
function followupHTML() {
  const f = S.followup; if (!f) return '';
  const a = f.answer && f.answer.answer;
  const gate = f.answer && f.answer.gate;
  const qs = [['evidence', '原文依据'], ['withdraw', '撤回推演'], ['premises', '隐含前提'], ['free', '自定义追问']];
  const grounded = (a && a.grounded) || [];
  const inferred = (a && a.inferred) || [];
  const prop = a && a.propagation;
  return `
    <div class="scrim" data-act="close-followup"></div>
    <aside class="followup-panel" role="dialog" aria-label="追问">
      <div class="followup-head"><div><div class="small mut">追问</div><div class="followup-title">${esc(targetLabel(f.target))}</div></div><span class="grow"></span><button class="tool-btn" data-act="close-followup">${icon('close')}</button></div>
      <div class="q-tabs">${qs.map(([k, v]) => `<button class="${f.question === k ? 'on' : ''}" data-act="followup-q" data-q="${k}">${v}</button>`).join('')}</div>
      <div class="followup-body">
        ${f.loading ? '<div class="skeleton"></div><div class="skeleton" style="width:66%"></div><div class="small mut">正在核对原文与推理…</div>' : ''}
        ${f.error ? `<div class="card err small">${esc(f.error)}</div>` : ''}
        ${a ? `<div class="card"><div class="row"><h3 style="flex:1;margin:0">原文可验证依据</h3><span class="pill ok">${gate && gate.ok ? '已核对' : '部分降级'}</span></div>${grounded.length ? grounded.map((g) => `<button class="grounded-item" data-act="followup-grounded" data-node="${esc(g.node)}" data-para="${esc(g.para)}" data-quote="${esc(g.quote)}"><div class="small"><span class="pagebadge">${esc(pageLabel(g.para))}</span>${esc(g.text)}</div><div class="quote">「${esc(g.quote)}」</div></button>`).join('') : '<div class="empty">没有可直接核对的原文依据。</div>'}</div>
          <div class="card inferred-card"><div class="row"><h3 style="flex:1;margin:0">模型外推说明</h3><span class="pill">非原文内容</span></div>${inferred.length ? inferred.map((x) => `<div class="inferred-item">${esc(x.text || '')}${(x.nodes || []).length ? `<div class="small mut">涉及：${(x.nodes || []).map(esc).join('、')}</div>` : ''}</div>`).join('') : '<div class="empty">没有额外外推。</div>'}</div>
          ${prop ? `<div class="card"><h3>撤回推演</h3><div class="small">失去依据 <b class="err">${prop.collapsed}</b> 个、被削弱 <b>${prop.weakened}</b> 个。</div>${(prop.affected || []).map((x) => `<div class="item"><b>${esc(x.title)}</b><div class="small mut">${esc(x.state)}${(x.because || []).length ? ' · 原因链：' + x.because.map(esc).join(' → ') : ''}</div></div>`).join('')}<button class="btn small" data-act="followup-apply">在图上高亮</button></div>` : ''}
          <div class="small mut">${gate ? `回答门禁：${gate.grounded} 条依据通过${gate.dropped ? `，${gate.dropped} 条降级` : ''}` : ''} ${f.answer.mode ? ` · ${f.answer.mode}` : ''}</div>` : ''}
        ${f.question === 'free' ? `<div class="card"><h3>自定义追问</h3><textarea id="followupInput" class="field" rows="3" placeholder="关于这条内容的疑问…">${esc(f.custom || '')}</textarea><div class="row" style="margin-top:8px"><button class="btn small primary" data-act="followup-send">提问</button><span class="small mut">离线模式会提示需要 Live；原文依据仍可用。</span></div></div>` : ''}
      </div>
    </aside>`;
}
async function askFollowup() {
  const f = S.followup; if (!f) return;
  f.loading = true; f.error = null; renderOverlays();
  try {
    const d = doc();
    const r = await api('/api/explain', { doc: refOf(d), target: f.target, question: f.question, text: f.custom || '', disabled: [...S.disabled] });
    f.answer = r;
  } catch (e) { f.error = e.message + (e.hint ? ' ' + e.hint : ''); }
  f.loading = false; renderOverlays();
}
function openFollowup(target, question = 'evidence') {
  S.followup = { target, question, answer: null, loading: question !== 'free', error: null, custom: '' };
  renderOverlays();
  if (question !== 'free') askFollowup();
}
function selectFollowupGrounded(el) {
  const quote = el.dataset.quote || '';
  const para = el.dataset.para || '';
  S.followup = null;
  if (quote && para) { S.highlight = { para, quote }; const i = paras().findIndex((p) => p.id === para); if (i >= 0) S.para = i + 1; }
  refresh();
  requestAnimationFrame(() => { const x = document.querySelector('.para.hl') || document.querySelector('.para.current'); if (x) x.scrollIntoView({ behavior: 'smooth', block: 'center' }); });
}
function applyFollowup() {
  const f = S.followup; const prop = f && f.answer && f.answer.answer && f.answer.answer.propagation;
  if (!prop) return;
  S.disabled = new Set(prop.disabled || []);
  S.states = {}; S.disabled.forEach((x) => S.states[x] = 'withdrawn');
  (prop.affected || []).forEach((a) => S.states[a.id] = a.state);
  S.prop = prop; S.followup = null; refresh();
}

function snapshotOf(d) {
  return { title: docTitle(d), text: d.text || '', edsl: d.edsl || '', gate: d.gate || null,
    doc: d.doc || null, paragraphs: d.paragraphs || [], source: d.source || null,
    scene: d.scene || S.scene, paper: d.paper || null,
    recommended_view: d.recommended_view || null, recommend_reason: d.recommend_reason || null };
}
async function saveWorkspace() {
  const d = doc(); if (!d || !d.doc) { setToast('先打开一份文档。'); return; }
  const id = String(d.id || 'doc').replace(/[^A-Za-z0-9_-]/g, '-');
  try {
    await api('/api/workspace/save', { kind: 'doc', id, snapshot: snapshotOf(d) });
    setToast('已保存到工作区。');
    if (S.workspace) openWorkspace();
  } catch (e) { setToast(e.message + (e.hint ? ' ' + e.hint : '')); }
}
async function openWorkspace() {
  S.workspace = { loading: true, items: [], error: null };
  renderOverlays();
  try {
    const r = await api('/api/workspace/list', { kind: 'doc' });
    S.workspace = { loading: false, items: r.items || [], error: null };
  } catch (e) { S.workspace = { loading: false, items: [], error: e.message }; }
  renderOverlays();
}
async function useWorkspace(id) {
  try {
    const r = await api('/api/workspace/get', { kind: 'doc', id });
    const snap = r.snapshot;
    const nid = uniqueId(snap.id || 'saved');
    const nd = { ...snap, id: nid, sample: false, saved: true, title: snap.title || '未命名文档',
      gate: snap.gate || { ok: true, stats: {} }, doc: snap.doc || {}, paragraphs: snap.paragraphs || [], text: snap.text || '' };
    S.docs.set(nid, nd); S.workspace = null;
    await openDoc(nid, { scene: nd.scene || 'read' });
    setToast('已从工作区打开。');
  } catch (e) { setToast(e.message + (e.hint ? ' ' + e.hint : '')); }
}
async function deleteWorkspace(id) {
  if (!window.confirm('从工作区删除这份快照？')) return;
  try { await api('/api/workspace/delete', { kind: 'doc', id }); openWorkspace(); setToast('已删除。'); }
  catch (e) { setToast(e.message); }
}
function workspaceHTML() {
  const w = S.workspace || { loading: false, items: [] };
  const items = w.loading ? '<div class="skeleton"></div><div class="skeleton" style="width:60%"></div>'
    : w.error ? `<div class="small err">${esc(w.error)}</div>`
    : (w.items.length ? w.items.map((x) => `<div class="ws-item"><div class="grow"><b>${esc(x.title)}</b><div class="small mut">${esc(sceneLabel(x.scene))} · ${esc(x.id)}</div></div><button class="btn small" data-act="workspace-use" data-id="${esc(x.id)}">打开</button><button class="btn small ghost" data-act="workspace-del" data-id="${esc(x.id)}">删除</button></div>`).join('') : '<div class="empty">工作区还是空的。打开文档后「保存到工作区」。</div>');
  return `<div class="scrim" data-act="close-workspace"></div><div class="modal-wrap"><div class="modal workspace-modal" role="dialog" aria-label="工作区"><div class="modal-head"><h2>工作区</h2><span class="grow"></span><button class="tool-btn" data-act="close-workspace">${icon('close')}</button></div><div class="small mut" style="margin-bottom:10px">本地 JSON 快照，刷新或重启服务后仍可恢复。</div><div class="ws-list">${items}</div><div class="row" style="margin-top:14px"><button class="btn primary" data-act="workspace-save">${icon('save')} 保存当前文档</button><button class="btn ghost" data-act="close-workspace">关闭</button></div></div></div>`;
}
function downloadFile(filename, content, mime) {
  const blob = new Blob([content], { type: mime || 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function exportDoc(format) {
  const d = doc(); if (!d) { setToast('先打开一份文档。'); return; }
  if (format === 'svg') {
    const svg = document.querySelector('#graphScroll svg');
    if (svg) {
      const content = '<?xml version="1.0" encoding="UTF-8"?>\n' + new XMLSerializer().serializeToString(svg);
      downloadFile(docTitle(d).replace(/[^\w\u4e00-\u9fa5-]+/g, '-') + '.svg', content, 'image/svg+xml');
      setToast('已导出当前结构图。'); return;
    }
  }
  try {
    const r = await api('/api/export', { doc: refOf(d), format });
    downloadFile(r.filename || ('aura-prism.' + format), r.content, r.mime);
    setToast('已导出 ' + (r.filename || format) + '。');
  } catch (e) { setToast(e.message + (e.hint ? ' ' + e.hint : '')); }
}

/* ── overlays ────────────────────────────────────────────── */
function renderOverlays() {
  const o = $('#overlays');
  if (!o) return;
  let html = '';
  if (S.toast) html += `<div class="toast" role="status">${esc(S.toast)}</div>`;
  if (S.drawer) html += drawerHTML();
  if (S.palette) html += paletteHTML();
  if (S.help) html += helpHTML();
  if (S.paste) html += pasteHTML();
  if (S.followup) html += followupHTML();
  if (S.workspace) html += workspaceHTML();
  if (S.compiling) html += compileHTML();
  if (S.menu) html += menuHTML();
  if (S.viewMenu) html += viewMenuHTML();
  o.innerHTML = html;
  if (S.palette) { const i = $('#paletteInput'); if (i && document.activeElement !== i) { i.focus(); i.setSelectionRange(i.value.length, i.value.length); } }
  if (S.paste) { const t = $('#pasteText'); if (t && document.activeElement !== t) t.focus(); }
}
function drawerHTML() {
  const d = doc(); const g = d && d.gate; const dbg = S.lastDebug || {};
  const tabs = [['source', '源码'], ['gate', '核对'], ['runtime', '运行']];
  let body = '';
  if (S.drawerTab === 'source') body = `<div class="card"><div class="row"><h3 style="flex:1">文档源码</h3><button class="btn small" data-act="copy" data-kind="edsl">复制</button></div><pre>${hl(d ? d.edsl || '' : '')}</pre></div>`;
  else if (S.drawerTab === 'gate') {
    const st = g && g.stats || {};
    body = `<div class="card"><h3>原文核对</h3><div>${g && g.ok ? '<b style="color:var(--ok)">全部通过</b>' : '<b class="err">有未通过项</b>'} · 原文依据 ${st.anchors_ok || 0}/${st.anchors || 0} · ${st.nodes || 0} 个内容 · ${st.relations || 0} 条关系</div>${(g && g.errors || []).length ? `<div style="margin-top:10px">${g.errors.map((e) => `<div class="err small">${esc(e.code)} · ${esc(e.node || '')} · ${esc(e.message)}</div>`).join('')}</div>` : '<div class="small mut" style="margin-top:8px">每条引文都能在原文对应段落逐字找到。</div>'}</div>`;
  } else {
    body = `<div class="card"><h3>本轮运行</h3><div class="small" style="line-height:1.8">模式：${esc(dbg.mode || (d && d.mode) || '样例')}<br>耗时：${dbg.elapsed != null ? dbg.elapsed + ' ms' : '未记录'}<br>输入：${dbg.chars != null ? dbg.chars + ' 字' : ((d && d.text || '').length + ' 字')}<br>尝试：${dbg.attempts != null ? dbg.attempts : '—'}</div>${(dbg.notes || []).length ? `<div class="small mut" style="margin-top:8px">${dbg.notes.map(esc).map((x) => `<div>· ${x}</div>`).join('')}</div>` : ''}</div>
      <div class="card"><div class="row"><h3 style="flex:1">最近请求</h3><button class="btn small" data-act="copy" data-kind="curl">复制 curl</button></div>${S.log.slice(0, 12).map((r, i) => `<div class="req ${i === S.logSel ? 'sel' : ''}" data-act="log-sel" data-i="${i}"><span>${r.method} ${esc(r.path)}${r.error ? ' · <b class="err">' + esc(r.error) + '</b>' : ''}</span><span>${r.status || '—'} · ${r.ms}ms</span></div>`).join('') || '<div class="empty">还没有请求。</div>'}</div>`;
  }
  return `<div class="scrim" data-act="close-drawer"></div><aside class="drawer" role="dialog" aria-label="开发者抽屉"><div class="drawer-head"><h2>开发者抽屉</h2><span class="mut small">⌘I / Ctrl+I</span><span class="grow"></span><button class="tool-btn" data-act="close-drawer">${icon('close')}</button></div><div class="drawer-tabs">${tabs.map(([k, v]) => `<button class="${S.drawerTab === k ? 'on' : ''}" data-act="drawer-tab" data-tab="${k}">${v}</button>`).join('')}</div><div class="drawer-body">${body}</div></aside>`;
}
function hl(src) {
  return esc(src).replace(/(&quot;(?:[^&]|&(?!quot;))*?&quot;)|(\((?:doc|concept|claim|evidence|relation|model|param|rule|src|title|layout|order|role|method|result|limitation|step)\b)|\b(thesis|assumption|conclusion|supports|depends|causes|contrasts|refutes|problem|contribution|method-step|result|limitation)\b|([()])/g, (m, s, h, t, p) => s ? `<span class="s">${s}</span>` : h ? `<span class="p">(</span><span class="h">${h.slice(1)}</span>` : t ? `<span class="t">${t}</span>` : `<span class="p">${p}</span>`);
}
function paletteHTML() {
  const items = paletteItems().filter((x) => !S.paletteQ || x.label.toLowerCase().includes(S.paletteQ.toLowerCase()) || (x.sub || '').toLowerCase().includes(S.paletteQ.toLowerCase()));
  if (S.paletteSel >= items.length) S.paletteSel = Math.max(0, items.length - 1);
  let last = '';
  const list = items.map((x, i) => {
    let group = '';
    if (x.group !== last) { group = `<div class="cmd-group">${esc(x.group)}</div>`; last = x.group; }
    return group + `<div class="cmd ${i === S.paletteSel ? 'on' : ''}" data-act="cmd" data-i="${i}"><span>${x.icon ? icon(x.icon) : ''}</span><span>${esc(x.label)}</span>${x.sub ? `<span class="muted small">${esc(x.sub)}</span>` : ''}${x.kbd ? `<span class="kbd">${esc(x.kbd)}</span>` : ''}</div>`;
  }).join('');
  return `<div class="scrim" data-act="close-palette"></div><div class="palette"><input id="paletteInput" placeholder="搜索文档、场景、视图或操作…" value="${esc(S.paletteQ)}" autocomplete="off"><div class="palette-list" id="paletteList">${list || '<div class="empty">没有匹配项</div>'}</div></div>`;
}
function paletteItems() {
  const out = [];
  for (const s of S.samples) out.push({ group: '文档', label: s.title, sub: sceneLabel(s.scene), icon: 'file', act: 'open', id: s.id });
  for (const [k, v] of Object.entries(SCENES)) {
    if (k === 'read') continue;
    out.push({ group: '场景', label: `切换为${v.label}`, icon: v.icon, act: 'set-scene', scene: k });
  }
  if (S.screen === 'read') for (const v of availableViews()) out.push({ group: '解释视图', label: VIEWS[v].label, act: 'set-view', view: v });
  out.push({ group: '操作', label: '新建对话阅读', icon: 'chat', act: 'new-session' });
  out.push({ group: '操作', label: '上传文档', icon: 'upload', act: 'upload' });
  out.push({ group: '操作', label: '保存到工作区', icon: 'save', act: 'workspace-save' });
  out.push({ group: '操作', label: '打开工作区', icon: 'folder', act: 'workspace-open' });
  out.push({ group: '操作', label: '导出 Markdown', icon: 'download', act: 'export', format: 'markdown' });
  out.push({ group: '操作', label: '导出 HTML', icon: 'download', act: 'export', format: 'html' });
  out.push({ group: '操作', label: '导出 SVG', icon: 'download', act: 'export', format: 'svg' });
  out.push({ group: '操作', label: '粘贴文字并解读', icon: 'paste', act: 'paste', kbd: 'P' });
  out.push({ group: '操作', label: S.drawer ? '关闭开发者抽屉' : '打开开发者抽屉', icon: 'code', act: 'drawer', kbd: '⌘I' });
  out.push({ group: '操作', label: '快捷键帮助', icon: 'help', act: 'help', kbd: '?' });
  out.push({ group: '操作', label: '回到首屏', icon: 'home', act: 'home' });
  out.push({ group: '操作', label: '切换主题', icon: 'sun', act: 'theme' });
  return out;
}
function helpHTML() {
  const rows = [['j / ↓ / Space', '下一段'], ['k / ↑', '上一段'], ['⌘K / Ctrl+K', '命令面板'], ['⌘I / Ctrl+I', '开发者抽屉'], ['- / =', '解释粒度'], ['Esc', '关闭浮层 / 取消选中'], ['?', '这张帮助']];
  return `<div class="scrim" data-act="close-help"></div><div class="modal-wrap"><div class="modal"><div class="modal-head"><h2>快捷键</h2><span class="grow"></span><button class="tool-btn" data-act="close-help">${icon('close')}</button></div><div class="modal-body"><div class="help-grid">${rows.map(([k, v]) => `<div><kbd>${esc(k)}</kbd></div><div class="mut">${esc(v)}</div>`).join('')}</div></div><div class="modal-foot"><span class="small muted">输入框聚焦时不会触发单键快捷键。</span></div></div></div>`;
}
function pasteHTML() {
  return `<div class="scrim" data-act="close-paste"></div><div class="modal-wrap"><div class="modal"><div class="modal-head"><h2>粘贴文字</h2><span class="grow"></span><button class="tool-btn" data-act="close-paste">${icon('close')}</button></div><div class="modal-body"><input class="field" id="pasteTitle" placeholder="标题（可选）"><textarea class="field" id="pasteText" placeholder="把文章、笔记或报告贴在这里。空行分段，# 开头是标题。" style="margin-top:10px"></textarea><p class="small muted" style="margin:10px 0 0">会先离线理解结构，再逐条核对原文。没有 API Key 也能用。</p></div><div class="modal-foot"><span class="small muted" id="pasteMsg"></span><span class="grow"></span><button class="btn" data-act="close-paste">取消</button><button class="btn primary" data-act="paste-submit">解读</button></div></div></div>`;
}
function compileHTML() {
  const c = S.compiling || {};
  const secs = c.started ? Math.round((Date.now() - c.started) / 1000) : 0;
  return `<div class="compile-layer"><div class="compile-box"><div class="spin"></div><div class="stage">${esc(c.stage || '正在解析原文')}</div><p>${esc(c.hint || '通常几秒内完成。')}</p><div class="skeleton" style="width:82%;margin:16px auto 8px"></div><div class="skeleton" style="width:64%;margin:8px auto"></div><p>${secs} 秒</p><div class="progress-line"><i style="width:${Math.min(92, 8 + secs * 6)}%"></i></div></div></div>`;
}
function menuHTML() {
  const themeLabel = S.theme === 'auto' ? '跟随系统' : S.theme === 'light' ? '浅色' : '深色';
  return `<div class="scrim" style="background:transparent" data-act="close-menu"></div><div class="menu">
    <button class="menu-item" data-act="palette">${icon('spark')} 命令面板 <span class="grow"></span><kbd>⌘K</kbd></button>
    <button class="menu-item" data-act="upload">${icon('upload')} 上传文档</button>
    <button class="menu-item" data-act="new-session">${icon('chat')} 新建对话阅读</button>
    <button class="menu-item" data-act="paste">${icon('paste')} 粘贴文字</button>
    <button class="menu-item" data-act="drawer">${icon('code')} 开发者抽屉 <span class="grow"></span><kbd>⌘I</kbd></button>
    <div class="menu-sep"></div>
    <button class="menu-item" data-act="workspace-save">${icon('save')} 保存到工作区</button>
    <button class="menu-item" data-act="workspace-open">${icon('folder')} 工作区…</button>
    <button class="menu-item" data-act="export" data-format="markdown">${icon('download')} 导出 Markdown</button>
    <button class="menu-item" data-act="export" data-format="html">${icon('download')} 导出 HTML</button>
    <button class="menu-item" data-act="export" data-format="svg">${icon('download')} 导出 SVG</button>
    <div class="menu-sep"></div>
    <button class="menu-item" data-act="set-scene" data-scene="${S.scene === 'read' ? 'paper' : 'read'}">${icon('book')} 切换为${S.scene === 'read' ? '论文精读' : '普通阅读'}</button>
    <button class="menu-item" data-act="theme">${icon('sun')} 主题：${themeLabel}</button>
    <div class="menu-sep"></div>
    <button class="menu-item" data-act="help">${icon('help')} 快捷键</button>
    <button class="menu-item" data-act="home">${icon('home')} 回到首屏</button>
  </div>`;
}
function viewMenuHTML() {
  const order = availableViews();
  return `<div class="scrim" style="background:transparent" data-act="close-view-menu"></div><div class="view-menu">${order.map((v) => `<button class="${S.view === v ? 'on' : ''}" data-act="set-view" data-view="${v}">${esc(VIEWS[v].label)}${S.view === v ? icon('check', 'ic') : ''}</button>`).join('')}</div>`;
}

/* ── interactions ────────────────────────────────────────── */
async function selectNode(id) {
  const d = doc(); if (!d) return;
  const n = allNodes(d).find((x) => x.id === id); if (!n) return;
  S.sel = id;
  if (n.src) {
    S.highlight = { para: n.src.para, quote: n.src.quote || '' };
    const idx = paras(d).findIndex((p) => p.id === n.src.para);
    if (idx >= 0) S.para = idx + 1;
  }
  refresh();
  requestAnimationFrame(() => {
    const el = document.querySelector('.para.hl') || document.querySelector('.para.current');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  });
}
function gotoPara(n, scroll = true) {
  const d = doc(); if (!d) return;
  const guided = S.scene === 'guided' || S.view === 'guided';
  const max = Math.max(1, paras(d).length);
  S.para = clamp(n, 1, max); S.highlight = null; S.sel = null;
  if (guided) {
    const cached = S.readSteps[S.para];
    S.readStep = cached || null;
    S.readLoading = !cached && !!(S.readSession || S.readLoading);
    S.readError = null;
  }
  refresh();
  if (scroll) requestAnimationFrame(() => scrollPara(S.para, 'smooth'));
  if (guided) loadReadStep(S.para, { silent: true });
}
function scrollPara(n, behavior = 'smooth') {
  const el = document.querySelector(`.para[data-para-n="${n}"]`);
  if (el) el.scrollIntoView({ behavior, block: 'center' });
}
function scrollSelected() { const el = document.querySelector('.para.hl'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); }

function localPropagate(docData, dis) {
  const nodes = [...(docData.claims || []), ...(docData.evidence || []), ...(docData.concepts || [])], rels = docData.relations || [];
  const rank = { withdrawn: 3, collapsed: 2, weakened: 1, ok: 0 };
  let st = {}; nodes.forEach((n) => st[n.id] = dis.includes(n.id) ? 'withdrawn' : 'ok');
  const soft = (id) => rels.filter((r) => r.to === id && (r.type === 'supports' || r.type === 'causes')).map((r) => r.from);
  const hard = (id) => rels.filter((r) => r.from === id && r.type === 'depends').map((r) => r.to);
  for (let k = 0; k < nodes.length + 2; k++) {
    const nx = {}; let changed = false;
    for (const n of nodes) {
      const c = st[n.id]; let v;
      if (c === 'withdrawn') v = c;
      else {
        const s = soft(n.id), h = hard(n.id), dead = (x) => rank[st[x]] >= 2, weak = (x) => rank[st[x]] >= 1;
        v = h.some(dead) ? 'collapsed' : (s.length && s.every(dead)) ? 'collapsed' : [...s, ...h].some(weak) ? 'weakened' : 'ok';
      }
      nx[n.id] = v; if (v !== c) changed = true;
    }
    st = nx; if (!changed) break;
  }
  return { affected: nodes.filter((n) => st[n.id] === 'collapsed' || st[n.id] === 'weakened').map((n) => ({ id: n.id, title: n.title, state: st[n.id] })) };
}
async function toggleNode(id) {
  const d = doc(); if (!d) return;
  S.disabled.has(id) ? S.disabled.delete(id) : S.disabled.add(id);
  const dis = [...S.disabled];
  let r;
  try { r = await api('/api/propagate', { doc: refOf(d), disabled: dis }); }
  catch (e) { r = localPropagate(d.doc, dis); }
  S.states = {}; dis.forEach((x) => S.states[x] = 'withdrawn');
  (r.affected || []).forEach((a) => S.states[a.id] = a.state);
  S.prop = r; S.sel = id;
  if (!(d.doc.claims || []).some((x) => x.id === id)) S.sel = null;
  refresh();
}

async function runCompile(text, title) {
  if (!text || !text.trim()) { setToast('先粘贴一点文字再解读。'); return; }
  if (text.length > 200000) { setToast('文本超过 20 万字上限，请按章节拆开后再试。'); return; }
  S.compiling = { started: Date.now(), stage: '正在解析原文', hint: '先切分段落，再提取论点与证据。' };
  S.paste = false; render();
  clearInterval(S.compileTimer);
  S.compileTimer = setInterval(() => {
    if (!S.compiling) return;
    const secs = (Date.now() - S.compiling.started) / 1000;
    if (secs > 3.5) { S.compiling.stage = '正在提取论点与证据'; S.compiling.hint = '长文会慢一点，可以先去喝口水。'; }
    if (secs > 8) { S.compiling.stage = '正在核对原文依据'; S.compiling.hint = '每条解释都要回到原文里逐字核对。'; }
    renderOverlays();
  }, 500);
  try {
    const started = now();
    const r = await api('/api/compile', { text, title: title || '' });
    const id = uniqueId(r.id || 'doc');
    const scene = r.scene || detectScene(text);
    S.docs.set(id, { ...r, id, text, scene, sample: false, title: r.title || title || '未命名文档' });
    S.lastDebug = { mode: r.mode, elapsed: Math.round(now() - started), chars: text.length, attempts: r.attempts, notes: r.notes || [] };
    clearInterval(S.compileTimer); S.compiling = null;
    await openDoc(id, { scene });
    setToast('已经读完了。每条结论都可以回到原文核对。');
  } catch (e) {
    clearInterval(S.compileTimer); S.compiling = null; render();
    setToast(e.message + (e.hint ? ' ' + e.hint : ''));
  }
}
function detectScene(text) {
  const heads = (text.match(/^#{1,3}\s*(摘要|abstract|引言|introduction|相关工作|related work|方法|method|实验|experiment|结论|conclusion|参考文献|references)/gim) || []).length;
  if (heads >= 3) return 'paper';
  if (text.length > 2400) return 'guided';
  return 'read';
}
function readFileAsText(file) {
  return new Promise((resolve, reject) => { const r = new FileReader(); r.onload = () => resolve(String(r.result || '')); r.onerror = () => reject(r.error); r.readAsText(file); });
}
let pdfjsPromise = null;
function loadPdfjs() {
  if (!pdfjsPromise) pdfjsPromise = import('/vendor/pdfjs/pdf.min.mjs');
  return pdfjsPromise;
}
async function extractPdfPages(file) {
  const pdfjs = await loadPdfjs();
  pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
  const data = new Uint8Array(await file.arrayBuffer());
  const pdf = await pdfjs.getDocument({ data }).promise;
  const pages = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    if (S.compiling) { S.compiling.stage = `正在读取 PDF 第 ${i} / ${pdf.numPages} 页`; S.compiling.hint = '文字只在本机浏览器里抽取；扫描件没有文字层时会提示。'; renderOverlays(); }
    const page = await pdf.getPage(i);
    const tc = await page.getTextContent();
    let text = '';
    for (const item of tc.items) {
      if (item.str) text += item.str + (item.hasEOL ? '\n' : ' ');
    }
    pages.push({ page: i, text: text.replace(/[ \t]+\n/g, '\n').trim() });
  }
  return pages;
}
function pagesText(pages) { return pages.map((p) => p.text).join('\n\n'); }
async function uploadDocument(file) {
  if (!file) return;
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  const format = ext === 'markdown' ? 'md' : ext === 'htm' ? 'html' : ext;
  if (!['md', 'txt', 'html', 'pdf'].includes(format)) { setToast('目前支持 Markdown、TXT、HTML 与 PDF。'); return; }
  const stem = file.name.replace(/\.[^.]+$/, '');
  const started = Date.now();
  S.compiling = { started, stage: '正在解析原文', hint: '文件只在本机解析，不上传到第三方。' };
  S.paste = false; render();
  clearInterval(S.compileTimer);
  S.compileTimer = setInterval(() => { if (S.compiling) { S.compiling.elapsed = Date.now() - started; renderOverlays(); } }, 500);
  try {
    let payload = { filename: file.name };
    let localText = '';
    if (format === 'pdf') {
      S.compiling.stage = '正在打开 PDF'; renderOverlays();
      const pages = await extractPdfPages(file);
      payload.format = 'pdf-text'; payload.pages = pages;
      localText = pagesText(pages);
    } else {
      payload.format = format; payload.content = await readFileAsText(file);
      localText = payload.content;
    }
    if (S.compiling) { S.compiling.stage = localText.length > 12000 ? '正在分块理解长文' : '正在提取论点与证据'; S.compiling.hint = '先过原文核对，再画解释。'; renderOverlays(); }
    const r = await api('/api/upload', payload);
    const text = r.text || localText;
    const id = uniqueId(r.id || 'doc');
    const scene = r.scene || detectScene(text);
    S.docs.set(id, { ...r, id, text, scene, sample: false, title: r.title || stem, source: r.source, outline: r.outline });
    S.lastDebug = r.debug || { mode: r.mode, elapsed: Math.round(Date.now() - started), chars: text.length, attempts: r.attempts, notes: r.notes || [] };
    clearInterval(S.compileTimer); S.compiling = null;
    await openDoc(id, { scene });
    setToast(`已打开 ${file.name}${r.chunks ? ` · ${r.chunks} 块合并` : ''}`);
  } catch (e) {
    clearInterval(S.compileTimer); S.compiling = null; render();
    setToast(e.message + (e.hint ? ' ' + e.hint : ''));
  }
}
async function handleFiles(files) {
  if (!files || !files.length) return;
  if (files.length > 1) setToast(`收到 ${files.length} 个文件，正在依次打开。`);
  for (const file of files) await uploadDocument(file);
}
function pickFile() {
  let input = $('#fileInput');
  if (!input) { input = document.createElement('input'); input.type = 'file'; input.id = 'fileInput'; input.accept = '.md,.markdown,.txt,.html,.htm,.pdf'; input.multiple = true; input.style.display = 'none'; document.body.appendChild(input); input.addEventListener('change', () => { handleFiles(input.files); input.value = ''; }); }
  input.click();
}
function copyText(text) {
  if (!text) return;
  if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(() => setToast('已复制。')).catch(() => fallbackCopy(text));
  else fallbackCopy(text);
}
function fallbackCopy(text) { const t = document.createElement('textarea'); t.value = text; t.style.position = 'fixed'; t.style.opacity = '0'; document.body.appendChild(t); t.select(); try { document.execCommand('copy'); setToast('已复制。'); } catch (e) { setToast('复制失败，请手动选择。'); } t.remove(); }
function curlOf(r) {
  if (!r) return '';
  const base = location.origin + r.path;
  if (r.method === 'GET') return `curl -sS '${base}'`;
  return `curl -sS -X POST '${base}' -H 'Content-Type: application/json' --data '${safeJSON(r.body)}'`;
}
function runCommand(i) {
  const items = paletteItems().filter((x) => !S.paletteQ || x.label.toLowerCase().includes(S.paletteQ.toLowerCase()) || (x.sub || '').toLowerCase().includes(S.paletteQ.toLowerCase()));
  const x = items[i]; if (!x) return;
  S.palette = false;
  if (x.act === 'open') openDoc(x.id);
  else if (x.act === 'set-scene') setScene(x.scene);
  else if (x.act === 'set-view') { S.view = x.view; refresh(); if (S.view === 'guided') startRead(doc()); }
  else if (x.act === 'new-session') { startConversation(); }
  else if (x.act === 'upload') { pickFile(); }
  else if (x.act === 'workspace-save') saveWorkspace();
  else if (x.act === 'workspace-open') { S.palette = false; openWorkspace(); }
  else if (x.act === 'export') { S.palette = false; exportDoc(x.format); }
  else if (x.act === 'paste') { S.paste = true; renderOverlays(); }
  else if (x.act === 'drawer') { S.drawer = !S.drawer; renderOverlays(); }
  else if (x.act === 'help') { S.help = true; renderOverlays(); }
  else if (x.act === 'home') goHome();
  else if (x.act === 'theme') cycleTheme();
  else render();
}
function setScene(scene) {
  S.scene = scene; S.view = defaultView(scene); S.menu = false;
  if (scene === 'compare') { S.compareA = S.docId; S.compareB = S.docId === 'monolith-first' ? 'services-first' : 'monolith-first'; S.diffResult = null; }
  refresh();
  if (scene === 'guided') startRead(doc());
}
function cycleTheme() {
  S.theme = S.theme === 'auto' ? 'light' : S.theme === 'light' ? 'dark' : 'auto';
  localStorage.setItem('prism-theme', S.theme);
  refresh();
}

/* ── event binding ───────────────────────────────────────── */
function bindHome() {
  const dz = $('#drop'); if (!dz) return;
  ['dragenter', 'dragover'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('over'); }));
  ['dragleave', 'drop'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove('over'); }));
  dz.addEventListener('drop', (e) => handleFiles(e.dataTransfer.files));
}
function bindReader() {
  const d = doc(); if (!d) return;
  if (S.view === 'sandbox') bindSandbox();
  const da = $('#dA'), db = $('#dB');
  if (da) da.onchange = () => { S.compareA = da.value; S.diffResult = null; S.diffKey = null; S.diffError = null; loadDiff(S.compareA, S.compareB); };
  if (db) db.onchange = () => { S.compareB = db.value; S.diffResult = null; S.diffKey = null; S.diffError = null; loadDiff(S.compareA, S.compareB); };
  const dm = $('#diffMode');
  if (dm) dm.onchange = () => { S.compareMode = dm.value; S.diffResult = null; S.diffKey = null; S.diffError = null; loadDiff(S.compareA, S.compareB); };
}
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;
  if (act === 'home') goHome();
  else if (act === 'scene-card') { await openDoc(el.dataset.id, { scene: el.dataset.scene }); }
  else if (act === 'open') { await openDoc(el.dataset.id); }
  else if (act === 'paste') { S.paste = true; S.menu = false; renderOverlays(); }
   else if (act === 'new-session') { S.menu = false; startConversation(); }
  else if (act === 'session-send') sendSession();
  else if (act === 'workspace-save') { S.menu = false; saveWorkspace(); }
  else if (act === 'workspace-open') { S.menu = false; openWorkspace(); }
  else if (act === 'workspace-use') useWorkspace(el.dataset.id);
  else if (act === 'workspace-del') deleteWorkspace(el.dataset.id);
  else if (act === 'close-workspace') { S.workspace = null; renderOverlays(); }
  else if (act === 'export') { S.menu = false; exportDoc(el.dataset.format); }
  else if (act === 'session-undo') undoSession();
  else if (act === 'session-view') { S.sessionViewTurn = +el.dataset.turn; S.menu = false; refresh(); }
  else if (act === 'session-current') { S.sessionViewTurn = null; refresh(); }
  else if (act === 'pick' || act === 'upload') pickFile();
  else if (act === 'palette') { S.palette = !S.palette; S.paletteQ = ''; S.paletteSel = 0; S.menu = false; renderOverlays(); }
  else if (act === 'help') { S.help = true; S.menu = false; renderOverlays(); }
  else if (act === 'theme') cycleTheme();
  else if (act === 'menu') { S.menu = !S.menu; S.viewMenu = false; renderOverlays(); }
  else if (act === 'view-menu') { S.viewMenu = !S.viewMenu; S.menu = false; renderOverlays(); }
  else if (act === 'close-menu') { S.menu = false; renderOverlays(); }
  else if (act === 'close-view-menu') { S.viewMenu = false; renderOverlays(); }
  else if (act === 'set-view') { S.view = el.dataset.view; S.viewMenu = false; refresh(); if (S.view === 'guided') startRead(doc()); }
  else if (act === 'set-scene') setScene(el.dataset.scene);
  else if (act === 'zoom') { S.zoom = +el.dataset.z; refresh(); }
  else if (act === 'graph-zoom') { S.graphScale = clamp(S.graphScale + (+el.dataset.dir) * 0.15, 0.45, 1.7); refresh(); }
  else if (act === 'graph-fit') { const wrap = $('#graphScroll'); const svg = $('#graphScroll svg'); if (wrap && svg) S.graphScale = clamp((wrap.clientWidth - 8) / (+svg.getAttribute('width') || 1), 0.4, 1.7); refresh(); }
  else if (act === 'rec-dismiss') { S.recommendDismissed = true; refresh(); }
  else if (act === 'rec-use') { S.view = el.dataset.view; refresh(); }
  else if (act === 'graph-mini') { const wrap = $('#graphScroll'); if (wrap) { const r = el.getBoundingClientRect(); const x = clamp((e.clientX - r.left) / r.width, 0, 1); const y = clamp((e.clientY - r.top) / r.height, 0, 1); wrap.scrollLeft = x * (wrap.scrollWidth - wrap.clientWidth); wrap.scrollTop = y * (wrap.scrollHeight - wrap.clientHeight); } }
  else if (act === 'node' || act === 'select-node') selectNode(el.dataset.id);
  else if (act === 'paper-step') { S.openStep = S.openStep === el.dataset.id ? null : el.dataset.id; selectNode(el.dataset.id); }
  else if (act === 'toggle-node') toggleNode(el.dataset.id);
  else if (act === 'followup') openFollowup({ kind: 'node', id: el.dataset.id }, el.dataset.q || 'evidence');
  else if (act === 'relation-followup') openFollowup({ kind: 'relation', from: el.dataset.from, to: el.dataset.to }, 'evidence');
  else if (act === 'close-followup') { S.followup = null; renderOverlays(); }
  else if (act === 'followup-q') { const f = S.followup; if (f) { f.question = el.dataset.q; f.answer = null; f.error = null; f.loading = el.dataset.q !== 'free'; renderOverlays(); if (el.dataset.q !== 'free') askFollowup(); } }
  else if (act === 'followup-send') { const f = S.followup; const t = $('#followupInput'); if (f && t) { f.custom = t.value.trim(); if (f.custom) askFollowup(); } }
  else if (act === 'followup-grounded') selectFollowupGrounded(el);
  else if (act === 'followup-apply') applyFollowup();
  else if (act === 'prev') gotoPara(S.para - 1);
  else if (act === 'next') gotoPara(S.para + 1);
  else if (act === 'para') gotoPara(+el.dataset.n, false);
  else if (act === 'read-node') selectReadNode(el.dataset.id);
  else if (act === 'read-current') gotoPara(S.readProgress);
  else if (act === 'read-retry') { if (S.readSession) loadReadStep(S.para); else startRead(doc()); }
  else if (act === 'drawer') { S.drawer = !S.drawer; S.menu = false; renderOverlays(); }
  else if (act === 'close-drawer') { S.drawer = false; renderOverlays(); }
  else if (act === 'drawer-tab') { S.drawerTab = el.dataset.tab; renderOverlays(); }
  else if (act === 'log-sel') { S.logSel = +el.dataset.i; renderOverlays(); }
  else if (act === 'copy') {
    if (el.dataset.kind === 'edsl') copyText(doc()?.edsl || '');
    else copyText(curlOf(S.log[S.logSel]));
  }
  else if (act === 'close-help') { S.help = false; renderOverlays(); }
  else if (act === 'close-paste') { S.paste = false; renderOverlays(); }
  else if (act === 'paste-submit') { const t = $('#pasteText'); const ti = $('#pasteTitle'); runCompile(t ? t.value : '', ti ? ti.value : ''); }
  else if (act === 'diff-run') { const a = S.compareA || S.docId, b = S.compareB; S.diffResult = null; loadDiff(a, b); }
  else if (act === 'cmd') runCommand(+el.dataset.i);
  else if (act === 'close-palette') { S.palette = false; renderOverlays(); }
});
document.addEventListener('change', (e) => {
  if (e.target.id === 'dA') { S.compareA = e.target.value; S.diffResult = null; S.diffError = null; loadDiff(S.compareA, S.compareB); }
  if (e.target.id === 'dB') { S.compareB = e.target.value; S.diffResult = null; S.diffError = null; loadDiff(S.compareA, S.compareB); }
});
document.addEventListener('input', (e) => {
  if (e.target.id === 'paletteInput') {
    S.paletteQ = e.target.value; S.paletteSel = 0;
    const list = $('#paletteList'); const items = paletteItems().filter((x) => !S.paletteQ || x.label.toLowerCase().includes(S.paletteQ.toLowerCase()) || (x.sub || '').toLowerCase().includes(S.paletteQ.toLowerCase()));
    let last = '';
    list.innerHTML = items.map((x, i) => { let group = ''; if (x.group !== last) { group = `<div class="cmd-group">${esc(x.group)}</div>`; last = x.group; } return group + `<div class="cmd ${i === S.paletteSel ? 'on' : ''}" data-act="cmd" data-i="${i}"><span>${x.icon ? icon(x.icon) : ''}</span><span>${esc(x.label)}</span>${x.sub ? `<span class="muted small">${esc(x.sub)}</span>` : ''}${x.kbd ? `<span class="kbd">${esc(x.kbd)}</span>` : ''}</div>`; }).join('') || '<div class="empty">没有匹配项</div>';
  }
});
document.addEventListener('keydown', (e) => {
  const tag = (e.target.tagName || '').toLowerCase();
  const typing = ['input', 'textarea', 'select'].includes(tag) || e.target.isContentEditable;
  if (e.key === 'Escape') {
    if (S.palette) { S.palette = false; renderOverlays(); return; }
    if (S.help) { S.help = false; renderOverlays(); return; }
    if (S.paste) { S.paste = false; renderOverlays(); return; }
    if (S.menu || S.viewMenu) { S.menu = S.viewMenu = false; renderOverlays(); return; }
    if (S.drawer) { S.drawer = false; renderOverlays(); return; }
    if (S.sel) { S.sel = null; S.highlight = null; refresh(); return; }
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); S.palette = !S.palette; S.paletteQ = ''; S.paletteSel = 0; renderOverlays(); return; }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'i') { e.preventDefault(); S.drawer = !S.drawer; renderOverlays(); return; }
  if (e.target.id === 'chatInput') {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendSession(); }
    return;
  }
  if (typing) {
    if (S.palette && e.key === 'ArrowDown') { e.preventDefault(); S.paletteSel = Math.min(S.paletteSel + 1, paletteItems().length - 1); renderOverlays(); }
    if (S.palette && e.key === 'ArrowUp') { e.preventDefault(); S.paletteSel = Math.max(0, S.paletteSel - 1); renderOverlays(); }
    if (S.palette && e.key === 'Enter') { e.preventDefault(); runCommand(S.paletteSel); }
    return;
  }
  if (e.key === '?') { S.help = true; renderOverlays(); return; }
  if (S.screen !== 'read') return;
  if (e.key === 'j' || e.key === 'ArrowDown' || e.key === ' ') { e.preventDefault(); gotoPara(S.para + 1); }
  else if (e.key === 'k' || e.key === 'ArrowUp') { e.preventDefault(); gotoPara(S.para - 1); }
  else if (e.key === '-' || e.key === '_') { S.zoom = clamp(S.zoom - 1, 0, 2); refresh(); }
  else if (e.key === '=' || e.key === '+') { S.zoom = clamp(S.zoom + 1, 0, 2); refresh(); }
});
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('drop', (e) => { if (!e.target.closest('#drop')) e.preventDefault(); });

// 本机开发：轮询页面资源摘要，改完自动刷新；?dev=0 可关闭。
let devHash = null;
function startDevPoll() {
  if (!['localhost', '127.0.0.1', '::1'].includes(location.hostname)) return;
  if (new URLSearchParams(location.search).get('dev') === '0') return;
  const tick = async () => {
    try {
      const r = await fetch('/api/dev/version', { cache: 'no-store' });
      if (r.ok) {
        const v = await r.json();
        if (devHash && v.hash !== devHash && !S.compiling && !S.paste) {
          setToast('检测到前端文件变化，正在刷新…');
          setTimeout(() => location.reload(), 350);
          return;
        }
        devHash = v.hash;
      }
    } catch (e) { /* 服务重启中：下次再试 */ }
    setTimeout(tick, 2500);
  };
  tick();
}
boot();
startDevPoll();
