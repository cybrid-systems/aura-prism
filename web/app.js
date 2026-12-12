/* Aura-Prism · 逐段读懂一篇文章：零构建前端，只做一件事。 */
import * as pdfjsLib from '/vendor/pdfjs/pdf.min.mjs';
pdfjsLib.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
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

const DEFAULT_LENS = { domains: { engineering: 1, life: 1, finance: 1 }, known: [], depth: 1, feedback: 0 };
function lensText(l) {
  const ds = Object.entries(l.domains).map(([k, v]) => `(${k} ${v})`).join(' ');
  const ks = l.known.map((k) => `"${String(k).replace(/"/g, '')}"`).join(' ');
  return `(reader-lens (analogy-domains ${ds}) (known-terms ${ks}) (depth-preference ${l.depth}) (feedback-count ${l.feedback}))`;
}
function parseLens(t) {
  const d = { engineering: 1, life: 1, finance: 1 };
  for (const m of String(t).matchAll(/\((engineering|life|finance)\s+(\d+)\)/g)) d[m[1]] = Number(m[2]);
  const known = [...String(t).matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  const dp = /\(depth-preference\s+(\d+)\)/.exec(String(t));
  const fc = /\(feedback-count\s+(\d+)\)/.exec(String(t));
  return { domains: d, known, depth: dp ? Math.max(1, Math.min(3, Number(dp[1]))) : 1, feedback: fc ? Number(fc[1]) : 0 };
}
function loadLens() {
  try { const raw = localStorage.getItem('prism-lens'); return raw ? parseLens(raw) : { ...DEFAULT_LENS, domains: { ...DEFAULT_LENS.domains }, known: [] }; }
  catch { return { ...DEFAULT_LENS, domains: { ...DEFAULT_LENS.domains }, known: [] }; }
}
function saveLens() {
  try { localStorage.setItem('prism-lens', lensText(S.lens)); } catch {}
}
function loadEli5Cache() {
  try { return new Map(Object.entries(JSON.parse(localStorage.getItem('prism-eli5') || '{}'))); } catch { return new Map(); }
}
function saveEli5Cache() {
  try {
    const obj = {};
    [...S.eli5Cache.entries()].slice(-100).forEach(([k, v]) => { obj[k] = v; });
    localStorage.setItem('prism-eli5', JSON.stringify(obj));
  } catch {}
}
const SESSION_KEY = 'prism-session';
function idbOpen() {
  return new Promise((res, rej) => {
    const r = indexedDB.open('prism-pdf', 1);
    r.onupgradeneeded = () => { try { r.result.createObjectStore('files'); } catch {} };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function idbPut(buf) {
  const db = await idbOpen();
  return new Promise((res, rej) => { const tx = db.transaction('files', 'readwrite'); tx.objectStore('files').put(buf, 'last'); tx.oncomplete = () => res(true); tx.onerror = () => rej(tx.error); });
}
async function idbGet() {
  const db = await idbOpen();
  return new Promise((res, rej) => { const tx = db.transaction('files', 'readonly'); const q = tx.objectStore('files').get('last'); q.onsuccess = () => res(q.result || null); q.onerror = () => rej(q.error); });
}
function saveSession() {
  if (!S.round && !S.pdfDoc) return;
  try {
    const payload = {
      v: 1, ts: Date.now(), title: S.title, round: S.round, viewing: S.viewing,
      paragraphs: S.paragraphs, states: [...S.states.entries()],
      expanded: [...S.expandedChapters], mainOnly: S.mainOnly, collapseChapters: S.collapseChapters,
      pdf: S.pdfDoc || S.pdfTotal ? {
        key: S.pdfKey || 'last', title: S.pdfTitle, total: S.pdfTotal, loaded: S.pdfLoaded,
        queue: S.pdfQueue, outline: S.pdfOutline, chapter: S.pdfChapter,
        headings: [...S.pdfHeadings.entries()], derived: S.pdfOutlineDerived,
      } : null,
    };
    localStorage.setItem(SESSION_KEY, JSON.stringify(payload));
  } catch (e) {
    try { localStorage.removeItem(SESSION_KEY); } catch {}
  }
}
function loadSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const x = JSON.parse(raw);
    return x && x.v === 1 ? x : null;
  } catch { return null; }
}
function clearSession() {
  try { localStorage.removeItem(SESSION_KEY); } catch {}
  idbPut(new ArrayBuffer(0)).catch(() => {});
}
async function restoreSession() {
  const x = loadSession();
  if (!x || !x.states || !x.states.length) return false;
  S.states = new Map(x.states.map(([k, v]) => [Number(k), v]));
  S.round = Number(x.round) || 0;
  S.viewing = x.viewing == null ? null : Number(x.viewing);
  S.paragraphs = x.paragraphs || [];
  S.title = x.title || S.title;
  refreshEli5Marks();
  S.expandedChapters = new Set(x.expanded || []);
  S.mainOnly = !!x.mainOnly;
  S.collapseChapters = x.collapseChapters !== false;
  S.focusPara = S.round;
  S.selected = null;
  S.propagate = null;
  S.highlight = null;
  if (x.pdf && x.pdf.total) {
    Object.assign(S, {
      pdfKey: x.pdf.key || 'last', pdfTitle: x.pdf.title || '', pdfTotal: x.pdf.total || 0,
      pdfLoaded: x.pdf.loaded || 0, pdfQueue: x.pdf.queue || [], pdfOutline: x.pdf.outline || [],
      pdfChapter: x.pdf.chapter || '', pdfHeadings: new Map(x.pdf.headings || []),
      pdfOutlineDerived: !!x.pdf.derived,
    });
    try {
      const buf = await idbGet();
      if (buf && buf.byteLength) {
        S.pdfDoc = await pdfjsLib.getDocument({ data: new Uint8Array(buf), isEvalSupported: false }).promise;
      }
    } catch (e) { S.pdfError = 'PDF 文件未能从本地恢复，已读段落与图仍在。'; }
  }
  S.fitPending = true;
  render();
  setToast('已回到上次读到的位置。');
  const ci = $('#composerInput'); if (ci) ci.focus();
  if (S.pdfDoc && S.pdfQueue.length < 3 && S.pdfLoaded < S.pdfTotal) ensurePdfAhead();
  return true;
}
function eli5DocKey() { return (S.title || 'doc').slice(0, 40); }
function eli5Key(pid, kind, text, depth, variant) { return `${eli5DocKey()}|${pid}|${kind}|${text}|${depth}|${variant}`; }
function refreshEli5Marks() {
  const pre = eli5DocKey() + '|';
  S.eli5Marks = new Set([...S.eli5Cache.keys()].filter((k) => k.startsWith(pre)).map((k) => k.split('|')[1]));
}
const S = {
  paragraphs: [], round: 0, title: '逐段理解', states: new Map(), viewing: null,
  focusPara: 0, selected: null, scrollPara: false, fitPending: false,
  layout: null, pos: { x: 0, y: 0, scale: 1 }, autoFit: true,
  busy: false, demo: null, example: null, debug: false,
  logs: [], lastError: null, theme: localStorage.getItem('prism-theme') || 'auto',
  drag: null, moved: false, toast: null, toastTimer: null,
  sessionId: '', window: 1, pdfDoc: null, pdfTotal: 0, pdfLoaded: 0, pdfQueue: [],
  pdfOutline: [], pdfHeadings: new Map(), pdfOutlineDerived: false, pdfChapter: '', pdfTitle: '', pdfBusy: false, pdfError: '', chaptersOpen: false,
  prefetchStats: null, lastStepMs: 0, mainOnly: false, propagate: null, prefetchOff: false,
  collapseChapters: true, expandedChapters: new Set(),
  lens: null, eli5: null, eli5Cache: new Map(), eli5Marks: new Set(), highlight: null,
  eli5Preheat: null, lensEditing: false, pdfKey: '',
};
window.__prism = { S, pdfjsLib };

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
        <div class="pane-head"><b>文章</b><span id="flowMode">逐段贴入</span><span class="grow"></span><span id="flowCount">0 段</span></div>
        <div class="chapter-row" id="chapterRow" hidden></div>
        <div class="flow-scroll" id="flowScroll"></div>
        <div class="composer">
          <div class="composer-box">
            <input type="file" id="pdfInput" accept="application/pdf,.pdf" hidden>
            <textarea id="composerInput" rows="2" placeholder="贴入下一段原文……"></textarea>
            <div class="composer-row">
              <button class="btn primary" id="appendBtn" data-act="append">加入理解</button>
              <button class="btn ghost" id="undoBtn" data-act="undo">撤回上一段</button>
              <button class="btn ghost" id="resetBtn" data-act="reset">清空重开</button>
              <span class="kbd-hint"><kbd>⌘</kbd><kbd>↵</kbd></span>
            </div>
          </div>
          <div class="flow-foot-hint"><button class="btn tiny" id="exampleBtn" data-act="example">试用示例 · 8 段长随笔</button><button class="btn tiny" id="pdfBtn" data-act="pdf">拖入 PDF</button></div>
        </div>
      </section>
      <section class="graph-pane" aria-label="理解图">
        <div class="graph-toolbar">
          <span class="label">阅读图</span><span class="count" id="graphCount"></span>
          <div class="graph-tools">
            <button class="btn tiny" id="foldBtn" data-act="fold" hidden>折叠早期章</button>
            <button class="btn tiny" id="trunkBtn" data-act="trunk" hidden>只看主干</button>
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
    <div class="eli5-bubble" id="eli5Bubble" hidden><button data-act="eli5-bubble">说人话</button></div>
    <div class="eli5-card" id="eli5Card" hidden></div>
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
  const queue = S.pdfQueue || [];
  const node = S.selected ? nodeById(S.selected) : null;
  const qPara = node && node.src ? node.src.para : null;
  const quote = node && node.src ? node.src.quote : '';
  const count = $('#flowCount');
  if (count) count.textContent = `${ps.length} 段${queue.length ? ` · ${queue.length} 待读` : ''}`;
  if (!ps.length && !queue.length) {
    if (S.pdfError) {
      box.innerHTML = `<div class="flow-empty"><b>${esc(S.pdfError)}</b><p>换一份带文字层的 PDF，或直接把文字粘贴到下面。</p></div>`;
    } else if (S.pdfBusy) {
      box.innerHTML = `<div class="flow-empty"><b>正在提取 PDF…</b><p>先读前 2–3 页；读到接近末尾时会自动加载后续页。</p></div>`;
    } else if (S.pdfDoc) {
      box.innerHTML = `<div class="flow-empty"><b>正在等待这段文字。</b><p>继续往下读，会自动加载后续页。</p></div>`;
    } else {
      box.innerHTML = `<div class="flow-empty"><b>从一段开始。</b>把文章的第一段贴在下面，或把 PDF 拖进窗口。理解图只保留这一段真正的骨架：核心主张、类比、例证与转折，不抄整句原文。</div>`;
    }
  } else {
    const read = ps.map((p, i) => {
      const n = i + 1;
      const cls = ['para-item'];
      if (S.focusPara === n) cls.push('focus');
      if (S.viewing != null && n > S.viewing) cls.push('future');
      if (S.viewing == null && n === S.round) cls.push('live');
      const hl = S.highlight && S.highlight.para === p.id ? S.highlight.quote : null;
      const useQuote = hl || (qPara === p.id ? quote : '');
      const page = p.page ? `<em>p.${p.page}</em>` : '';
      const mark = S.eli5Marks && S.eli5Marks.has(p.id) ? '<span class="eli5-mark" title="已解析过">·</span>' : '';
      return `<div class="${cls.join(' ')}" data-act="para" data-round="${n}" role="button" tabindex="0">
        <span class="num">#${n}${page}${mark}</span>
        <span class="body">${useQuote ? paraHTML(p.text || '', useQuote) : esc(p.text || '')}</span>
        <button class="para-act" data-act="eli5-passage" data-round="${n}" title="用小白话解析这一段">解析这段</button>
      </div>`;
    }).join('');
    const pending = queue.map((q, i) => {
      const n = ps.length + i + 1;
      return `<div class="para-item pending" aria-label="待读第 ${n} 段">
        <span class="num">#${n}<em>p.${q.page}</em></span>
        <span class="body">${esc(q.text || '')}</span>
      </div>`;
    }).join('');
    const more = S.pdfDoc && S.pdfLoaded < S.pdfTotal
      ? `<div class="pdf-more">还有 ${S.pdfTotal - S.pdfLoaded} 页，继续往下读时自动加载</div>` : '';
    const err = S.pdfError ? `<div class="pdf-more err">${esc(S.pdfError)}</div>` : '';
    box.innerHTML = read + pending + more + err;
  }
  renderChapterRow();
  if (S.scrollPara) {
    S.scrollPara = false;
    const el = box.querySelector('.para-item.focus');
    if (el) requestAnimationFrame(() => el.scrollIntoView({ behavior: 'smooth', block: 'center' }));
  }
}
/* ── PDF：浏览器端惰性分页 + 章节/页码 ─────────────────── */
function newSessionId() { return 's-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7); }
function cleanPdfText(s) {
  let t = String(s || '').normalize('NFKC').replace(/\s+/g, ' ').replace(/-\s+/g, '').trim();
  for (let i = 0; i < 4; i++) t = t.replace(/([\u3400-\u9fff])\s+([\u3400-\u9fff])/g, '$1$2');
  t = t.replace(/([\u3400-\u9fff])\s*,\s*/g, '$1，')
       .replace(/([\u3400-\u9fff])\s*;\s*/g, '$1；')
       .replace(/([\u3400-\u9fff])\s*:\s*/g, '$1：')
       .replace(/([\u3400-\u9fff])\s*\?/g, '$1？')
       .replace(/([\u3400-\u9fff])\s*!/g, '$1！');
  return t;
}
function pdfHeading(line) {
  if (!line || line.length > 38 || /[。！？；]$/.test(line)) return false;
  if (/^(第[一二三四五六七八九十百\d]+[章节部分]|[0-9]+(\.[0-9]+)+[ 、.]|[0-9]+[ 、.]|摘要|Abstract|引言|绪论|方法|实验|结论|讨论|参考文献|相关工作|背景|系统设计|实现|评估|附录)/i.test(line)) return true;
  return line.length <= 16 && !/[，,、：:]/.test(line);
}
function pdfPageParagraphs(items, pageNo, pageHeight) {
  const map = new Map();
  for (const it of items || []) {
    const str = String(it.str || '').replace(/\u00a0/g, ' ').trim();
    if (!str) continue;
    const y = Math.round(((it.transform && it.transform[5]) || 0) / 2) * 2;
    if (!map.has(y)) map.set(y, []);
    map.get(y).push({ x: (it.transform && it.transform[4]) || 0, s: str });
  }
  const lines = [...map.keys()].sort((a, b) => b - a).map((y) => ({
    y,
    line: map.get(y).sort((a, b) => a.x - b.x).map((p) => p.s).join('').normalize('NFKC').replace(/\s+/g, ' ').trim(),
  })).filter((x) => x.line);
  const out = [];
  let buf = [];
  let chapter = S.pdfChapter || '';
  const flush = () => {
    const text = cleanPdfText(buf.join(''));
    if (text.length >= 20) out.push({ text, page: pageNo, chapter });
    buf = [];
  };
  for (const { y, line } of lines) {
    if (/^(第?\s*\d+\s*页|\-\s*\d+\s*\-|\d+\s*\/\s*\d+|第\s*\d+\s*页.*)$/.test(line)) continue;
    const topBottom = y < 52 || y > pageHeight - 52;
    if (topBottom && line.length < 50 && !pdfHeading(line)) continue;
    if (pdfHeading(line)) {
      flush();
      if (/^第[一二三四五六七八九十百\d]+章/.test(line)) {
        chapter = line;
        S.pdfChapter = line;
        S.pdfHeadings.set(line, pageNo);
      } else if (!S.pdfChapter) {
        chapter = line;
        S.pdfHeadings.set(line, pageNo);
      }
      continue;
    }
    buf.push(line);
    const len = buf.join('').length;
    if ((/[。！？；]$/.test(line) && len >= 60) || len >= 220) flush();
  }
  flush();
  return out;
}
async function resolveOutline(items, doc) {
  const out = [];
  for (const it of items || []) {
    let page = 0;
    try {
      let dest = it.dest;
      if (typeof dest === 'string') dest = await doc.getDestination(dest);
      if (Array.isArray(dest) && dest[0]) page = (await doc.getPageIndex(dest[0])) + 1;
    } catch {}
    const children = await resolveOutline(it.items || [], doc);
    if (page > 0) out.push({ title: it.title || `第 ${page} 页`, page, children });
  }
  return out;
}
function outlineFlat(items, depth = 0, out = []) {
  for (const it of items || []) {
    out.push({ title: it.title, page: it.page, depth });
    outlineFlat(it.children, depth + 1, out);
  }
  return out;
}
function refreshPdfOutline() {
  if (!S.pdfOutlineDerived) return;
  S.pdfOutline = [...S.pdfHeadings.entries()].map(([title, page]) => ({ title, page, children: [] }));
}
async function loadPdfPages(until) {
  if (!S.pdfDoc || S.pdfBusy) return;
  S.pdfBusy = true;
  const target = Math.min(S.pdfTotal, Math.max(S.pdfLoaded + 1, until));
  try {
    while (S.pdfLoaded < target) {
      const pageNo = S.pdfLoaded + 1;
      const page = await S.pdfDoc.getPage(pageNo);
      const viewport = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      const ps = pdfPageParagraphs(tc.items, pageNo, viewport.height);
      if (ps.length) S.pdfQueue.push(...ps);
      S.pdfLoaded = pageNo;
      renderFlow();
      renderChapterRow();
    }
    if (S.pdfLoaded >= Math.min(3, S.pdfTotal) && !S.pdfQueue.length && !S.pdfError && S.pdfLoaded < S.pdfTotal) {
      S.pdfError = '';
    }
  } catch (e) {
    S.pdfError = '读取 PDF 失败：' + (e && e.message ? e.message : e);
  } finally {
    S.pdfBusy = false;
    refreshPdfOutline();
    renderFlow();
    renderChapterRow();
    saveSession();
  }
}
async function ingestPdf(file) {
  if (!file) return;
  S.pdfBusy = false;
  S.pdfError = '';
  S.pdfQueue = [];
  S.pdfLoaded = 0;
  S.pdfTotal = 0;
  S.pdfDoc = null;
  S.pdfOutline = [];
  S.pdfHeadings = new Map();
  S.pdfChapter = '';
  S.pdfTitle = file.name || 'PDF';
  S.chaptersOpen = false;
  S.paragraphs = [];
  S.round = 0;
  S.viewing = null;
  S.selected = null;
  S.focusPara = 0;
  S.sessionId = newSessionId();
  S.window += 1;
  S.states = new Map([[0, { ...EMPTY_STATE(), title: S.pdfTitle }]]);
  S.title = S.pdfTitle;
  setToast('正在打开 PDF…');
  render();
  try {
    const buf = await file.arrayBuffer();
    S.pdfKey = 'last';
    idbPut(buf).catch(() => {});
    const doc = await pdfjsLib.getDocument({ data: new Uint8Array(buf), isEvalSupported: false }).promise;
    S.pdfDoc = doc;
    S.pdfTotal = doc.numPages;
    try {
      const meta = await doc.getMetadata();
      const t = meta && meta.info && meta.info.Title;
      if (t && String(t).trim()) { S.pdfTitle = String(t).trim(); S.title = S.pdfTitle; refreshEli5Marks(); }
    } catch {}
    let outline = [];
    try { outline = await doc.getOutline(); } catch {}
    S.pdfOutline = outline ? await resolveOutline(outline, doc) : [];
    S.pdfOutlineDerived = !S.pdfOutline.length;
    await loadPdfPages(Math.min(3, S.pdfTotal));
    refreshPdfOutline();
    if (!S.pdfQueue.length && S.pdfLoaded < S.pdfTotal) await loadPdfPages(Math.min(6, S.pdfTotal));
    if (!S.pdfQueue.length) S.pdfError = '这份 PDF 没有可提取的文字，可能是扫描件。';
    setToast(`已打开 ${S.pdfTotal} 页 PDF`);
    const ci = $('#composerInput'); if (ci) ci.focus();
  } catch (e) {
    S.pdfError = '打开 PDF 失败：' + (e && e.message ? e.message : e);
  } finally {
    S.pdfBusy = false;
    render();
    saveSession();
  }
}
async function jumpPdf(page) {
  if (!S.pdfDoc) return;
  S.window += 1;
  S.chaptersOpen = false;
  await loadPdfPages(Math.min(S.pdfTotal, page + 2));
  const idx = S.pdfQueue.findIndex((p) => p.page >= page);
  if (idx >= 0) {
    S.pdfQueue = S.pdfQueue.slice(idx);
    S.focusPara = S.round + 1;
    S.scrollPara = false;
    setToast(`已跳到第 ${page} 页`);
  } else {
    setToast(`第 ${page} 页没有可提取的文字。`);
  }
  renderFlow();
  renderChapterRow();
  saveSession();
  schedulePrefetch();
}
function ensurePdfAhead() {
  if (S.pdfDoc && !S.pdfBusy && S.pdfLoaded < S.pdfTotal && S.pdfQueue.length < 3) {
    loadPdfPages(Math.min(S.pdfTotal, S.pdfLoaded + 3));
  }
}
async function appendPdfNext() {
  if (!S.pdfQueue.length) return false;
  const item = S.pdfQueue.shift();
  renderFlow();
  const ok = await appendText(item.text, { page: item.page, chapter: item.chapter, clearInput: false });
  if (!ok) S.pdfQueue.unshift(item);
  else ensurePdfAhead();
  renderFlow();
  renderChapterRow();
  return ok;
}
async function advance() {
  if (S.busy) return;
  const input = $('#composerInput');
  if (input && input.value.trim()) return appendText(input.value);
  if (S.pdfQueue.length) return appendPdfNext();
  if (S.pdfDoc && S.pdfLoaded < S.pdfTotal) {
    await loadPdfPages(Math.min(S.pdfTotal, S.pdfLoaded + 3));
    if (S.pdfQueue.length) return appendPdfNext();
  }
  if (S.viewing != null) stepRound(1);
}
function schedulePrefetch() {
  if (!S.sessionId || S.prefetchOff) return;
  const cur = currentState();
  const items = S.pdfQueue.slice(0, 2).map((q, i) => ({
    text: q.text, n: S.round + 1 + i,
    prev_main_id: i === 0 ? (cur.main_id || '') : '',
    prev_main_title: i === 0 ? (cur.main_title || '') : '',
    summary: cur.summary || '', lens: lensText(S.lens),
  }));
  if (!items.length) return;
  api('/api/focus/prefetch', { session: S.sessionId, window: S.window, mode: 'auto', items })
    .then((r) => { S.prefetchStats = r.prefetch || null; if (S.debug) renderDebug(); })
    .catch(() => {});
}
function renderChapterRow() {
  const row = $('#chapterRow');
  const mode = $('#flowMode');
  if (mode) mode.textContent = S.pdfDoc ? 'PDF 逐段读' : '逐段贴入';
  if (!row) return;
  if (!S.pdfDoc || !S.pdfOutline.length) { row.hidden = true; row.innerHTML = ''; return; }
  row.hidden = false;
  const flat = outlineFlat(S.pdfOutline);
  const cur = flat.find((c) => c.title === S.pdfChapter) || flat[0];
  const nice = (t) => /^第[一二三四五六七八九十百\d]+章/.test(t) ? t.replace(/^(第[一二三四五六七八九十百\d]+章)\s*/, '$1 ') : t;
  const idx = Math.max(0, flat.indexOf(cur));
  row.innerHTML = `<button class="chapter-current" data-act="chapters">${esc(nice(cur.title))} ▾</button>
    <span class="chapter-progress">已读 ${S.round} 段 · 已加载 ${S.pdfLoaded}/${S.pdfTotal} 页</span>
    ${S.chaptersOpen ? `<div class="chapter-list">${flat.map((c) => `<button class="${c.title === cur.title ? 'on' : ''}" data-act="chapter" data-page="${c.page}" style="padding-left:${14 + c.depth * 12}px">${esc(nice(c.title))}<span>p.${c.page}</span></button>`).join('')}</div>` : ''}`;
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
  map.chapter = '折叠推进';
  return map[n.role] || '接着推进';
}
function collapseChapters(nodes) {
  const withCh = nodes.filter((n) => n.src && n.src.chapter);
  const chapters = [...new Set(withCh.map((n) => n.src.chapter))];
  if (chapters.length < 3) return nodes;
  const current = (nodes[nodes.length - 1].src && nodes[nodes.length - 1].src.chapter) || chapters[chapters.length - 1];
  const seen = new Set();
  const out = [];
  for (const n of nodes) {
    const ch = n.src && n.src.chapter;
    if (!ch) { out.push(n); continue; }
    if (ch === current || S.expandedChapters.has(ch)) { out.push(n); continue; }
    if (seen.has(ch)) continue;
    seen.add(ch);
    const group = nodes.filter((x) => x.src && x.src.chapter === ch);
    const prim = group.filter((x) => x.primary);
    const lastP = prim[prim.length - 1] || group[group.length - 1];
    out.push({
      id: `ch-${out.length}`, title: lastP.title, primary: true, mother: true, role: 'chapter',
      chapter: ch, count: group.length, round: group[0].round, from: group[0].round,
      to: group[group.length - 1].round, src: { page: (group[0].src && group[0].src.page) || 0, chapter: ch },
    });
  }
  return out;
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
  const page = n.src && n.src.page ? `p.${n.src.page} · ` : '';
  const aff = S.propagate && (S.propagate.affected || []).find((a) => a.id === n.id);
  const pcls = aff ? `prop-${aff.state}` : '';
  const titleLines = lines.map((l, i) => `<tspan x="${primary ? 20 : 14}" dy="${i ? (primary ? 22 : 18) : 0}">${esc(l)}</tspan>`).join('');
  if (n.mother) {
    return `<g class="node spine-node mother-node ${sel} ${fresh}" data-node-id="${esc(n.id)}" data-chapter="${esc(n.chapter)}" transform="translate(${box.x},${box.y})">
      <rect class="node-bg" width="${box.w}" height="${box.h}" rx="11"/>
      <rect class="node-side" x="0" y="0" width="3.5" height="${box.h}" rx="1.7"/>
      <text class="node-kicker" x="20" y="19">第 ${n.from}–${n.to} 段 · 已折叠 ${n.count} 个节点 · 点击展开</text>
      <text class="node-title" x="20" y="38">${titleLines}</text>
      <title>${esc(n.chapter)} · ${esc(n.title)}</title>
    </g>`;
  }
  if (primary) {
    return `<g class="node spine-node role-${esc(n.role || 'develop')} ${sel} ${fresh} ${pcls}" data-node-id="${esc(n.id)}" transform="translate(${box.x},${box.y})">
      <rect class="node-bg" width="${box.w}" height="${box.h}" rx="11"/>
      <rect class="node-side" x="0" y="0" width="3.5" height="${box.h}" rx="1.7"/>
      <text class="node-kicker" x="20" y="19">第 ${n.round} 段 · ${page}${esc(roleLabel(n))}</text>
      <text class="node-title" x="20" y="38">${titleLines}</text>
      ${fresh ? `<circle class="new-dot" cx="${box.w - 13}" cy="13" r="2.8"/>` : ''}
      <title>${esc(n.title)}${quote ? '\n「' + esc(quote) + '」' : ''}</title>
    </g>`;
  }
  return `<g class="node support-node role-${esc(n.role || 'develop')} ${sel} ${fresh} ${pcls}" data-node-id="${esc(n.id)}" transform="translate(${box.x},${box.y})">
    <rect class="node-bg" width="${box.w}" height="${box.h}" rx="9"/>
    <text class="node-kicker" x="14" y="16">${page}${esc(roleLabel(n))}</text>
    <text class="node-title" x="14" y="32">${titleLines}</text>
    ${fresh ? `<circle class="new-dot" cx="${box.w - 11}" cy="10" r="2.4"/>` : ''}
    <title>${esc(n.title)}${quote ? '\n「' + esc(quote) + '」' : ''}</title>
  </g>`;
}
function renderGraph() {
  const st = viewState();
  const stage = $('#graphStage');
  const empty = $('#graphEmpty');
  let nodes = st.nodes || [];
  let rels = st.relations || [];
  if (S.mainOnly) {
    nodes = nodes.filter((n) => n.primary);
    const ids = new Set(nodes.map((n) => n.id));
    rels = rels.filter((r) => ids.has(r.from) && ids.has(r.to));
  }
  if (S.collapseChapters) {
    nodes = collapseChapters(nodes);
    const ids = new Set(nodes.map((n) => n.id));
    rels = rels.filter((r) => ids.has(r.from) && ids.has(r.to));
  }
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
  S.layout = layoutGraph({ ...st, nodes, relations: rels });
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
  const pg = node.src.page ? `p.${node.src.page} · ` : '';
  const ch = node.src.chapter ? ` · ${esc(node.src.chapter)}` : '';
  const aff = S.propagate && (S.propagate.affected || []).find((a) => a.id === node.id);
  const chain = aff && aff.because && aff.because.length
    ? `<div class="qwhy">因为：${aff.because.map((id) => esc((nodeById(id) || {}).title || id)).join('、')}</div>` : '';
  const canProp = node.kind === 'assumption' || /premise|assumption/.test(node.role || '');
  tip.innerHTML = `<div class="qmeta">${pg}原文 · 第 ${n} 段${ch}</div>${esc(node.src.quote || '')}${chain}
    <button class="quote-act" data-act="eli5-node" data-node="${esc(node.id)}">小白解析</button>
    ${canProp ? `<button class="quote-act" data-act="propagate" data-node="${esc(node.id)}">若此前提不成立</button>` : ''}`;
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
  if (S.propagate) {
    const c = S.propagate.collapsed || 0, w = S.propagate.weakened || 0;
    bar.innerHTML = `<span class="tag prop">若此不成立</span><span class="txt">${c} 个推论崩塌、${w} 个被削弱；红色/黄色节点是受影响的后续推论。Esc 退出。</span>`;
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
  const input = $('#composerInput');
  const typed = !!(input && input.value.trim());
  const canNext = !typed && (S.pdfQueue.length > 0 || (S.pdfDoc && S.pdfLoaded < S.pdfTotal));
  append.disabled = S.busy || !!S.demo;
  append.textContent = S.busy && !S.demo ? '正在理解…' : canNext ? '继续读下一段' : '加入理解';
  undo.disabled = S.busy || !!S.demo || S.round === 0;
  reset.disabled = S.busy || !!S.demo || (S.round === 0 && !S.pdfDoc);
  ex.disabled = S.busy || !!S.demo;
  ex.textContent = S.demo ? `演示中 ${S.demo.i} / ${S.demo.total}…` : '试用示例 · 8 段长随笔';
  const pdfBtn = $('#pdfBtn');
  if (pdfBtn) { pdfBtn.disabled = S.busy || !!S.demo || S.pdfBusy; pdfBtn.textContent = S.pdfBusy ? '正在读取 PDF…' : '拖入 PDF'; }
  const trunk = $('#trunkBtn');
  const fold = $('#foldBtn');
  const st = currentState();
  const chapters = new Set((st.nodes || []).map((n) => (n.src && n.src.chapter) || '').filter(Boolean)).size;
  if (trunk) {
    trunk.hidden = !((st.round || 0) >= 6 || chapters >= 3);
    trunk.textContent = S.mainOnly ? '看完整图' : '只看主干';
    trunk.classList.toggle('on', S.mainOnly);
  }
  if (fold) {
    fold.hidden = chapters < 3;
    fold.textContent = S.expandedChapters.size ? '重新折叠' : '折叠早期章';
  }
}
function renderDebug() {
  const b = $('#debugBody');
  if (!b) return;
  const st = viewState();
  const logs = S.logs.slice(0, 12).map((l) => `<div class="log-line"><b>${esc(l.method)} ${esc(l.path)}</b><span class="${l.error ? 'bad' : ''}">${l.status || '—'} · ${l.ms}ms${l.error ? ' · ' + esc(l.error) : ''}</span></div>`).join('') || '<div>还没有请求。</div>';
  b.innerHTML = `
    <h3>构建</h3>
    <div>stateless step · paragraphs: ${S.paragraphs.length}<br>round: ${S.round} · viewing: ${S.viewing == null ? 'live' : S.viewing}<br>nodes: ${(st.nodes || []).length} · relations: ${(st.relations || []).length} · mode: ${esc(st.mode || '—')}<br>core: ${esc(st.core_title || '—')}<br>question: ${esc(st.core_question || '—')}${st.note ? '<br>note: ' + esc(st.note) : ''}</div>
    <h3>PDF / 预取</h3>
    <div>pdf: ${S.pdfDoc ? `${S.pdfLoaded}/${S.pdfTotal} 页 · 队列 ${S.pdfQueue.length}` : '无'}<br>prefetch: ${S.prefetchStats ? `hit ${S.prefetchStats.hits || 0} · miss ${S.prefetchStats.misses || 0} · drop ${S.prefetchStats.dropped || 0} · pending ${S.prefetchStats.pending || 0} · limit ${S.prefetchStats.limit ?? '—'}` : '—'}<br>last step: ${S.lastStepMs}ms${S.prefetchStats ? ' · 本段命中 ' + (st.prefetch_hit ? '是' : '否') : ''}</div>
    <h3>Reader Lens</h3>
    <pre>${esc(lensText(S.lens || DEFAULT_LENS))}</pre>
    <div class="lens-actions"><button class="btn tiny" data-act="lens-edit">${S.lensEditing ? '收起编辑' : '编辑 S-expr'}</button><button class="btn tiny" data-act="lens-reset">重置透镜</button></div>
    ${S.lensEditing ? `<textarea id="lensTextArea" spellcheck="false">${esc(lensText(S.lens || DEFAULT_LENS))}</textarea><button class="btn tiny" data-act="lens-save">保存透镜</button>` : ''}
    <h3>小白解析</h3>
    <div>cache: ${S.eli5Cache.size} 条 · preheat: ${S.eli5Preheat ? `${S.eli5Preheat.warmed || 0} 个 / ${S.eli5Preheat.skipped || 'on'}` : '—'}</div>
    <h3>最近请求</h3><div>${logs}</div>
    <h3>本段 EDSL</h3><pre>${esc(st.edsl || '（尚无）')}</pre>`;
}
function render() {
  document.documentElement.dataset.theme = S.theme === 'auto' ? '' : S.theme;
  const dt = $('#docTitle');
  if (dt) dt.textContent = S.title || '逐段读懂一篇文章';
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
    const t0 = performance.now();
    const r = await api('/api/focus/step', {
      text: value, n, prev_main_id: prev.main_id || '', prev_main_title: prev.main_title || '',
      clusters: prev.clusters || [], summary: prev.summary || '', mode: 'auto',
      session: S.sessionId, window: S.window, page: opts.page || 0, chapter: opts.chapter || '',
      lens: lensText(S.lens),
    });
    S.lastStepMs = Math.round(performance.now() - t0);
    S.prefetchStats = r.prefetch || S.prefetchStats;
    const paragraph = r.paragraph || { id: `p${n}`, n, text: value.replace(/\s+/g, ' ').trim(), page: opts.page || 0, chapter: opts.chapter || '' };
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
      prefetch_hit: !!r.prefetch_hit,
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
    S.propagate = null;
    if (opts.clearInput !== false) { const i = $('#composerInput'); if (i) { i.value = ''; i.style.height = ''; } }
    setBusy(false);
    S.fitPending = S.autoFit;
    render();
    schedulePrefetch();
    preheatEli5();
    saveSession();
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
  const last = (currentState().paragraphs || [])[S.round - 1];
  if (last && last.page) S.pdfQueue.unshift({ text: last.text, page: last.page, chapter: last.chapter || '' });
  S.paragraphs = S.paragraphs.slice(0, -1);
  S.round = k;
  S.states.set(k, S.states.get(k) || EMPTY_STATE());
  S.viewing = null;
  S.focusPara = k;
  S.selected = null;
  S.propagate = null;
  S.window += 1;
  S.scrollPara = true;
  S.fitPending = S.autoFit;
  render();
  saveSession();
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
  S.propagate = null;
  S.pdfDoc = null; S.pdfTotal = 0; S.pdfLoaded = 0; S.pdfQueue = []; S.pdfOutline = []; S.pdfHeadings = new Map(); S.pdfOutlineDerived = false;
  S.pdfChapter = ''; S.pdfError = ''; S.chaptersOpen = false;
  S.sessionId = newSessionId();
  S.window += 1;
  S.prefetchStats = null;
  S.fitPending = true;
  clearSession();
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
  S.propagate = null;
  S.pdfDoc = null; S.pdfTotal = 0; S.pdfLoaded = 0; S.pdfQueue = []; S.pdfOutline = []; S.pdfHeadings = new Map(); S.pdfOutlineDerived = false;
  S.pdfChapter = ''; S.pdfError = ''; S.chaptersOpen = false;
  S.sessionId = newSessionId();
  S.window += 1;
  clearSession();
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
  S.propagate = null;
  S.highlight = null;
  S.focusPara = k;
  S.selected = null;
  S.scrollPara = false;
  S.fitPending = S.autoFit;
  hideQuote();
  render();
  saveSession();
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
async function propagateNode(id) {
  const n = nodeById(id);
  if (!n) return;
  const st = currentState();
  try {
    const r = await api('/api/focus/propagate', { nodes: st.nodes || [], relations: st.relations || [], disabled: [id] });
    S.propagate = r;
    render();
    setToast(`若「${n.title}」不成立：${r.collapsed || 0} 个推论崩塌，${r.weakened || 0} 个被削弱。Esc 退出。`);
  } catch (e) { setToast(e.message); }
}

/* ── 小白解析：三种触发 + 浮层 + 本地缓存 + Reader Lens ─── */
function paraByRound(round) { return (currentState().paragraphs || [])[Number(round) - 1] || null; }
function paraByPid(pid) {
  const m = /^p(\d+)$/.exec(String(pid || ''));
  return m ? paraByRound(Number(m[1])) : null;
}
function eli5Context() {
  const st = currentState();
  const s = [st.core_title || '', st.summary || ''].filter(Boolean).join('；');
  return s.slice(0, 600);
}
function positionEli5(anchor) {
  const card = $('#eli5Card');
  if (!card) return;
  const r = anchor || { left: innerWidth / 2, bottom: innerHeight / 2 };
  const w = Math.min(380, innerWidth - 24);
  let left = clamp(r.left, 12, Math.max(12, innerWidth - w - 12));
  let top = (r.bottom || 0) + 10;
  if (top > innerHeight - 280) top = Math.max(12, (r.top || 0) - 300);
  card.style.left = `${left}px`;
  card.style.top = `${clamp(top, 12, innerHeight - 120)}px`;
  card.style.width = `${w}px`;
}
function closeEli5() {
  S.eli5 = null;
  S.highlight = null;
  const card = $('#eli5Card');
  if (card) { card.hidden = true; card.innerHTML = ''; }
  const b = $('#eli5Bubble');
  if (b) b.hidden = true;
}
function renderEli5() {
  const card = $('#eli5Card');
  if (!card) return;
  const e = S.eli5;
  if (!e) { card.hidden = true; card.innerHTML = ''; return; }
  card.hidden = false;
  const a = e.answer;
  const title = String(e.text || '').slice(0, 28);
  const deeper = e.depth >= 3;
  let body = '';
  if (e.loading) {
    body = `<div class="eli5-loading">正在用大白话解释…</div>`;
  } else if (e.error) {
    body = `<div class="eli5-note bad">${esc(e.error)}</div>`;
  } else if (a) {
    const ev = a.evidence && a.evidence.quote;
    body = `
      <div class="eli5-section"><div class="eli5-label">一句话大白话</div><div class="eli5-plain">${esc(a.plain || '')}</div></div>
      ${a.analogy ? `<div class="eli5-section"><div class="eli5-label">通俗类比</div><div class="eli5-analogy">${esc(a.analogy)}</div></div>` : (a.source === 'offline' ? `<div class="eli5-note">离线基础模式暂不生成生活类比。</div>` : '')}
      <div class="eli5-section"><div class="eli5-label">它在本文里起什么作用</div><div class="eli5-role">${esc(a.role_in_article || '')}</div></div>
      ${ev ? `<button class="eli5-ev" data-act="eli5-evidence" data-para="${esc(a.evidence.paragraph_id || e.pid)}" data-quote="${esc(ev)}">原文依据：<mark>${esc(ev)}</mark></button>` : `<div class="eli5-note">未能在原文中定位到直接依据。</div>`}
      ${a.note ? `<div class="eli5-note">${esc(a.note)}</div>` : ''}`;
  }
  const pg = e.page ? `p.${e.page} · ` : '';
  card.innerHTML = `<div class="eli5-head"><span>小白解析 · ${pg}${esc(title)}</span><button class="icon-btn" data-act="eli5-close" aria-label="关闭">×</button></div>
    <div class="eli5-body">${body}</div>
    ${a && !e.loading && !e.error ? `<div class="eli5-actions">
      <button class="btn primary" data-act="eli5-deeper" ${deeper ? 'disabled' : ''}>${deeper ? '已经是最浅的解释了' : '还是没懂，再浅一层'}</button>
      <button class="eli5-link" data-act="eli5-variant">换个例子</button>
      ${e.kind === 'term' ? '<button class="eli5-link" data-act="eli5-known">这个概念我已经懂了</button>' : ''}
    </div>` : ''}`;
}
async function fetchEli5() {
  const e = S.eli5;
  if (!e) return;
  const key = eli5Key(e.pid, e.kind, e.text, e.depth, e.variant);
  const cached = S.eli5Cache.get(key);
  if (cached) {
    e.answer = { ...cached, cached: true };
    e.loading = false;
    renderEli5();
    return;
  }
  e.loading = true;
  e.error = '';
  renderEli5();
  try {
    const r = await api('/api/eli5', {
      session: S.sessionId, kind: e.kind, text: e.text, paragraph_id: e.pid,
      paragraph: e.paragraph, context: eli5Context(), depth: e.depth, variant: e.variant,
      lens: lensText(S.lens), mode: 'auto',
    });
    S.eli5Cache.set(key, r);
    saveEli5Cache();
    refreshEli5Marks();
    e.answer = r;
    e.loading = false;
    renderEli5();
    renderFlow();
  } catch (err) {
    e.loading = false;
    e.error = err.message + (err.hint ? ' ' + err.hint : '');
    renderEli5();
  }
}
function openEli5({ kind, text, pid, paragraph, anchor, page, chapter }) {
  if (!text || !paragraph) return;
  S.highlight = null;
  const bubble = $('#eli5Bubble'); if (bubble) bubble.hidden = true;
  S.eli5 = { kind, text, pid, paragraph, page: page || 0, chapter: chapter || '', depth: 1, variant: 0, answer: null, loading: true, error: '' };
  positionEli5(anchor);
  fetchEli5();
}
function eli5Deeper() {
  const e = S.eli5;
  if (!e || e.depth >= 3) return;
  e.depth += 1;
  e.answer = null;
  S.lens.depth = e.depth;
  saveLens();
  fetchEli5();
}
function eli5Variant() {
  const e = S.eli5;
  if (!e) return;
  const domain = (e.answer && e.answer.analogy_domain) || 'life';
  S.lens.domains[domain] = (S.lens.domains[domain] || 0) + 1;
  S.lens.feedback += 1;
  saveLens();
  e.variant += 1;
  e.answer = null;
  fetchEli5();
  if (S.debug) renderDebug();
}
function eli5Known() {
  const e = S.eli5;
  if (!e) return;
  if (!S.lens.known.includes(e.text)) S.lens.known.push(e.text);
  S.lens.feedback += 1;
  saveLens();
  setToast(`已记住：「${e.text}」后续不再主动解释。`);
  closeEli5();
  if (S.debug) renderDebug();
}
function eli5Evidence(para, quote) {
  S.highlight = { para, quote };
  const n = paraRound(para);
  if (n > 0) { S.focusPara = n; S.scrollPara = true; }
  renderFlow();
}
function preheatEli5() {
  const st = currentState();
  const p = (st.paragraphs || [])[st.round - 1];
  if (!p || st.mode !== 'llm') return;
  api('/api/eli5/preheat', {
    session: S.sessionId, paragraph_id: p.id, paragraph: p.text, context: eli5Context(),
    lens: lensText(S.lens), mode: 'auto',
  }).then((r) => { S.eli5Preheat = r; if (S.debug) renderDebug(); }).catch(() => {});
}

/* ── 事件 ───────────────────────────────────────────────── */
function bindStatic() {
  const vp = $('#graphViewport');
  if (vp) {
    vp.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('#quoteTip') || e.target.closest('[data-node-id]')) return;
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
      if (e.target.closest('#quoteTip')) return;
      const mother = e.target.closest('[data-chapter]');
      if (mother) { S.expandedChapters.add(mother.dataset.chapter); S.fitPending = true; render(); saveSession(); return; }
      const node = e.target.closest('[data-node-id]');
      if (node) selectNode(node.dataset.nodeId);
      else { S.selected = null; hideQuote(); render(); }
    });
  }
  const flow = $('#flowScroll');
  let eli5Press = null;
  if (flow) flow.addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'touch') return;
    const item = e.target.closest && e.target.closest('.para-item');
    if (!item) return;
    const round = Number(item.dataset.round);
    eli5Press = setTimeout(() => {
      const p = paraByRound(round);
      if (p) openEli5({ kind: 'passage', text: p.text.slice(0, 24), pid: p.id, paragraph: p.text, anchor: item.getBoundingClientRect(), page: p.page, chapter: p.chapter });
    }, 550);
  });
  if (flow) flow.addEventListener('pointerup', () => { if (eli5Press) clearTimeout(eli5Press); });
  if (flow) flow.addEventListener('pointermove', () => { if (eli5Press) clearTimeout(eli5Press); });
  if (flow) flow.addEventListener('mouseup', () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) { const b = $('#eli5Bubble'); if (b) b.hidden = true; return; }
    const text = String(sel.toString() || '').trim();
    if (text.length < 1 || text.length > 60) { const b = $('#eli5Bubble'); if (b) b.hidden = true; return; }
    const raw = sel.anchorNode;
    const el = raw && (raw.nodeType === 3 ? raw.parentElement : raw);
    const item = el && el.closest('.para-item');
    if (!item) return;
    const p = paraByRound(Number(item.dataset.round));
    if (!p) return;
    const rect = sel.getRangeAt(0).getBoundingClientRect();
    S.eli5Selection = { text, pid: p.id, paragraph: p.text, rect, page: p.page, chapter: p.chapter };
    const b = $('#eli5Bubble');
    if (b) {
      b.hidden = false;
      b.style.left = `${clamp(rect.left, 8, innerWidth - 100)}px`;
      b.style.top = `${clamp(rect.bottom + 6, 8, innerHeight - 50)}px`;
    }
  });
  const tip = $('#quoteTip');
  if (tip) tip.addEventListener('click', (e) => {
    const b = e.target.closest('[data-act]');
    if (!b) return;
    e.stopPropagation();
    const id = b.dataset.node || S.selected;
    if (b.dataset.act === 'propagate') propagateNode(id);
    else if (b.dataset.act === 'eli5-node') {
      const n = nodeById(id);
      if (n && n.src) {
        const p = paraByPid(n.src.para);
        if (p) openEli5({ kind: 'passage', text: n.title, pid: n.src.para, paragraph: p.text, anchor: tip.getBoundingClientRect(), page: p.page, chapter: p.chapter });
      }
    }
  });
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
      renderControls();
    });
  }
  const pdfInput = $('#pdfInput');
  if (pdfInput) pdfInput.addEventListener('change', () => {
    const f = pdfInput.files && pdfInput.files[0];
    pdfInput.value = '';
    if (f) ingestPdf(f);
  });
  const hasFiles = (e) => e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
  window.addEventListener('dragover', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    document.body.classList.add('dropping');
  });
  window.addEventListener('dragleave', (e) => {
    if (e.target === document.documentElement) document.body.classList.remove('dropping');
  });
  window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    document.body.classList.remove('dropping');
    const f = [...(e.dataTransfer.files || [])].find((x) => /pdf$/i.test(x.name) || x.type === 'application/pdf');
    if (f) ingestPdf(f);
    else setToast('请拖入一份 PDF 文件。');
  });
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
  if (!el) {
    if (S.eli5 && !e.target.closest('#eli5Card,#eli5Bubble')) closeEli5();
    return;
  }
  const act = el.dataset.act;
  if (act === 'append') {
    const i = $('#composerInput');
    if (!i || !i.value.trim()) await advance();
    else await appendText(i.value);
  } else if (act === 'undo') undo();
  else if (act === 'reset') reset();
  else if (act === 'example') startExample();
  else if (act === 'para') viewRound(Number(el.dataset.round));
  else if (act === 'fit') { S.autoFit = true; S.fitPending = true; render(); }
  else if (act === 'theme') cycleTheme();
  else if (act === 'debug') toggleDebug();
  else if (act === 'pdf') { const f = $('#pdfInput'); if (f) f.click(); }
  else if (act === 'chapters') { S.chaptersOpen = !S.chaptersOpen; renderChapterRow(); }
  else if (act === 'chapter') { await jumpPdf(Number(el.dataset.page)); }
  else if (act === 'trunk') { S.mainOnly = !S.mainOnly; S.fitPending = true; render(); saveSession(); }
  else if (act === 'fold') { S.expandedChapters.clear(); S.fitPending = true; render(); saveSession(); }
  else if (act === 'propagate') { await propagateNode(el.dataset.node || S.selected); }
  else if (act === 'eli5-close') closeEli5();
  else if (act === 'eli5-bubble') {
    const sel = S.eli5Selection;
    if (sel) openEli5({ kind: 'term', text: sel.text, pid: sel.pid, paragraph: sel.paragraph, anchor: sel.rect, page: sel.page, chapter: sel.chapter });
  }
  else if (act === 'eli5-passage') {
    const p = paraByRound(Number(el.dataset.round));
    if (p) openEli5({ kind: 'passage', text: p.text.slice(0, 24), pid: p.id, paragraph: p.text, anchor: el.getBoundingClientRect(), page: p.page, chapter: p.chapter });
  }
  else if (act === 'eli5-deeper') eli5Deeper();
  else if (act === 'eli5-variant') eli5Variant();
  else if (act === 'eli5-known') eli5Known();
  else if (act === 'eli5-evidence') eli5Evidence(el.dataset.para, el.dataset.quote);
  else if (act === 'lens-reset') { S.lens = { ...DEFAULT_LENS, domains: { ...DEFAULT_LENS.domains }, known: [] }; saveLens(); renderDebug(); setToast('Reader Lens 已重置。'); }
  else if (act === 'lens-edit') { S.lensEditing = !S.lensEditing; renderDebug(); }
  else if (act === 'lens-save') {
    const ta = $('#lensTextArea');
    if (ta) {
      try {
        const next = parseLens(ta.value);
        if (!String(ta.value).includes('reader-lens')) throw new Error('缺少 reader-lens');
        S.lens = next;
        saveLens();
        S.lensEditing = false;
        renderDebug();
        setToast('Reader Lens 已保存。');
      } catch (e) { setToast('透镜 S-expr 格式不对：' + e.message); }
    }
  }
});
document.addEventListener('keydown', (e) => {
  const tag = (e.target.tagName || '').toLowerCase();
  const composerEmpty = e.target && e.target.id === 'composerInput' && !String(e.target.value || '').trim();
  const typing = (['input', 'textarea', 'select'].includes(tag) || e.target.isContentEditable) && !composerEmpty;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'i') {
    e.preventDefault();
    toggleDebug();
    return;
  }
  if (e.key === 'Escape') {
    if (S.eli5) { closeEli5(); return; }
    if (S.debug) { toggleDebug(); return; }
    if (S.propagate) { S.propagate = null; render(); return; }
    if (S.selected) { S.selected = null; hideQuote(); render(); return; }
    if (S.viewing != null) { viewRound(S.round); return; }
    return;
  }
  if (!typing && e.target.id !== 'composerInput' && (e.key === 'e' || e.key === 'E')) {
    e.preventDefault();
    const p = paraByRound(S.viewing == null ? S.round : S.viewing);
    if (p) openEli5({ kind: 'passage', text: p.text.slice(0, 24), pid: p.id, paragraph: p.text, anchor: { left: innerWidth / 2, top: 180, bottom: 180 }, page: p.page, chapter: p.chapter });
    return;
  }
  if (typing) return;
  if (e.key === 'ArrowUp') { e.preventDefault(); stepRound(-1); }
  else if (e.key === 'ArrowDown' || e.key === ' ') { e.preventDefault(); advance(); }
});
window.addEventListener('beforeunload', () => saveSession());
window.addEventListener('resize', () => {
  if (S.autoFit) fit(false);
});

/* ── 启动 ───────────────────────────────────────────────── */
async function boot() {
  S.lens = loadLens();
  S.eli5Cache = loadEli5Cache();
  refreshEli5Marks();
  S.sessionId = newSessionId();
  S.window = 1;
  S.prefetchOff = new URLSearchParams(location.search).get('prefetch') === '0';
  shell();
  if (await restoreSession()) return;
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
