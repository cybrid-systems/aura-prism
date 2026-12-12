import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const FIX = (name) => path.join(HERE, 'fixtures', name);

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8787';
const SHOT = process.env.E2E_SHOTS || 'e2e/screenshots';
fs.mkdirSync(SHOT, { recursive: true });

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const pageErrors = [];
const consoleErrors = [];
const focusBodies = [];
page.on('pageerror', (e) => pageErrors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('request', (r) => {
  if (/\/api\/focus\/(step|prefetch)/.test(r.url())) {
    const b = r.postDataBuffer();
    if (b) focusBodies.push(b.length);
  }
});

let passed = 0;
const failed = [];
async function step(name, fn) {
  try { await fn(); passed++; console.log('✓ ' + name); }
  catch (e) {
    failed.push(name);
    console.log('✗ ' + name + ' :: ' + e.message);
    try { await page.screenshot({ path: `${SHOT}/pdf-fail-${passed}.png`, fullPage: true }); } catch {}
  }
}
function assert(c, m) { if (!c) throw new Error(m); }
async function waitRead(n) {
  await page.waitForFunction((k) => document.querySelectorAll('.para-item:not(.pending)').length === k, n, { timeout: 30000 });
}
async function state() {
  return page.evaluate(() => {
    const S = window.__prism.S;
    const st = S.states.get(S.round) || {};
    const nodes = [...document.querySelectorAll('[data-node-id]')].map((g) => {
      const r = g.getBoundingClientRect();
      return { id: g.dataset.nodeId, mother: !!g.dataset.chapter, x: r.x, y: r.y, w: r.width, h: r.height };
    });
    let overlap = 0;
    for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i], b = nodes[j];
      if (a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1) overlap++;
    }
    return {
      round: S.round, queue: S.pdfQueue.length, loaded: S.pdfLoaded, total: S.pdfTotal,
      chapters: [...new Set((st.nodes || []).map((n) => (n.src && n.src.chapter) || '').filter(Boolean))],
      mothers: nodes.filter((n) => n.mother).length,
      nodes: nodes.length, overlap, window: S.window,
      pf: S.prefetchStats, last: S.lastStepMs,
      flow: document.querySelector('#flowCount').textContent,
      chapterRow: document.querySelector('#chapterRow').innerText,
      graph: document.querySelector('#graphCount').textContent,
      advance: document.querySelector('#advanceBar').innerText,
    };
  });
}

await page.goto(BASE, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#composerInput');
await page.waitForTimeout(300);

await step('拖入 30 页 PDF：2 秒内出现前 2–3 页段落，带 p.N 与章节行', async () => {
  const t0 = Date.now();
  await page.setInputFiles('#pdfInput', FIX('long-tech.pdf'));
  await page.waitForFunction(() => document.querySelectorAll('.para-item.pending').length >= 4, { timeout: 30000 });
  const ms = Date.now() - t0;
  assert(ms < 2000, `首屏 ${ms}ms 超过 2 秒`);
  const d = await state();
  assert(d.queue >= 4, '首屏待读段落不足 4');
  assert(d.loaded >= 2 && d.loaded <= 3, `首屏加载页数异常：${d.loaded}`);
  assert(!(await page.locator('#chapterRow').getAttribute('hidden')), '章节行不可见');
  assert((await page.locator('#chapterRow').innerText()).includes('第一章'), '章节行没有第一章');
  assert(await page.locator('.para-item.pending .num em').count() >= 4, '段落缺少 p.N 页码');
  await page.screenshot({ path: `${SHOT}/issue23-first.png`, fullPage: true });
});

const times = [];
await step('Space 连续推进 15 段：1–2 增量、预取命中、无重叠、早期章节折叠', async () => {
  for (let i = 1; i <= 15; i++) {
    const t = Date.now();
    await page.keyboard.press('Space');
    await waitRead(i);
    await page.waitForTimeout(i < 15 ? 120 : 400);
    times.push(Date.now() - t);
  }
  const d = await state();
  assert(d.round === 15, `读到第 ${d.round} 段`);
  assert(d.chapters.length >= 3, `只读了 ${d.chapters.length} 章`);
  assert(d.mothers >= 2, `早期章节没有折叠为母节点（${d.mothers}）`);
  assert(d.overlap === 0, `节点重叠 ${d.overlap}`);
  assert(d.pf && d.pf.hits >= 10, `预取命中不足：${JSON.stringify(d.pf)}`);
  assert(d.last < 1500, `最后一段耗时 ${d.last}ms`);
  assert((await page.locator('#chapterRow').innerText()).includes('已读 15 段'), '章节进度没有更新');
  await page.screenshot({ path: `${SHOT}/issue23-round15.png`, fullPage: true });
  await page.locator('.graph-pane').screenshot({ path: `${SHOT}/issue23-round15-right.png` });
});

await step('只看主干：只留主结论，不触发任何 LLM 请求；再点恢复', async () => {
  const before = await page.evaluate(() => document.querySelectorAll('[data-node-id]').length);
  const reqStart = focusBodies.length;
  const urls = [];
  const onReq = (r) => { if (/\/api\/(compile|focus\/step)/.test(r.url())) urls.push(r.url()); };
  page.on('request', onReq);
  await page.click('#trunkBtn');
  await page.waitForTimeout(350);
  const after = await page.evaluate(() => document.querySelectorAll('[data-node-id]').length);
  assert(after < before, `只看主干后节点没有减少：${before} → ${after}`);
  assert(urls.length === 0, '只看主干触发了 LLM/构图请求：' + urls.join(','));
  page.off('request', onReq);
  await page.click('#trunkBtn');
  await page.waitForTimeout(300);
  const restored = await page.evaluate(() => document.querySelectorAll('[data-node-id]').length);
  assert(restored === before, `恢复完整图失败：${restored} ≠ ${before}`);
  assert(focusBodies.length >= reqStart, '请求记录异常');
});

await step('点母节点无损展开，再一键折叠', async () => {
  const before = await page.evaluate(() => ({ nodes: document.querySelectorAll('[data-node-id]').length, mothers: document.querySelectorAll('[data-chapter]').length }));
  await page.locator('[data-chapter]').first().click();
  await page.waitForTimeout(350);
  const expanded = await page.evaluate(() => ({ nodes: document.querySelectorAll('[data-node-id]').length, mothers: document.querySelectorAll('[data-chapter]').length }));
  assert(expanded.nodes > before.nodes && expanded.mothers < before.mothers, `展开失败：${JSON.stringify(expanded)}`);
  await page.click('#foldBtn');
  await page.waitForTimeout(300);
  const folded = await page.evaluate(() => ({ nodes: document.querySelectorAll('[data-node-id]').length, mothers: document.querySelectorAll('[data-chapter]').length }));
  assert(folded.nodes === before.nodes && folded.mothers === before.mothers, `重新折叠失败：${JSON.stringify(folded)}`);
});

await step('章节行跳页：窗口版本 +1，旧预取被丢弃，队列换到目标页', async () => {
  const before = await state();
  const statsBefore = await page.evaluate(async () => {
    const S = window.__prism.S;
    const r = await fetch('/api/focus/prefetch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session: S.sessionId, window: S.window, mode: 'auto', items: [] }) });
    return (await r.json()).prefetch;
  });
  await page.click('#chapterRow .chapter-current');
  const items = page.locator('.chapter-list button');
  assert(await items.count() >= 2, '章节目录不足两项');
  await items.nth(1).click();
  await page.waitForTimeout(900);
  const after = await state();
  const statsAfter = await page.evaluate(async () => {
    const S = window.__prism.S;
    const r = await fetch('/api/focus/prefetch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session: S.sessionId, window: S.window, mode: 'auto', items: [] }) });
    return (await r.json()).prefetch;
  });
  assert(after.window > before.window, '跳页后窗口版本没有递增');
  assert(statsAfter.dropped > statsBefore.dropped, `旧窗口预取没有被丢弃：${statsBefore.dropped} → ${statsAfter.dropped}`);
  assert(after.queue > 0, '跳页后没有待读段落');
  const q = await page.evaluate(() => window.__prism.S.pdfQueue.slice(0, 2).map((p) => ({ page: p.page, chapter: p.chapter })));
  assert(q[0].page > 1, '队列没有换到目标页');
  await page.screenshot({ path: `${SHOT}/issue23-jump.png`, fullPage: true });
});

await step('追加假设段：若此前提不成立，确定性高亮受影响推论，Esc 恢复', async () => {
  await page.fill('#composerInput', '如果所有节点永远不失效，系统当然能保持一致。但网络分区会让节点各自为政，所以必须保留版本冲突。');
  await page.click('#appendBtn');
  await page.waitForFunction(() => document.querySelectorAll('.para-item:not(.pending)').length === 16, { timeout: 20000 });
  await page.waitForTimeout(300);
  assert(await page.locator('.role-premise').count() > 0, '没有生成前提节点');
  await page.locator('.role-premise').first().click();
  await page.waitForTimeout(300);
  const btn = page.locator('.quote-act[data-act=propagate]');
  assert(await btn.count() === 1, '前提节点旁没有「若此前提不成立」');
  const reqStart = focusBodies.length;
  await btn.click();
  await page.waitForTimeout(700);
  const prop = await page.evaluate(() => ({ n: document.querySelectorAll('.prop-collapsed,.prop-weakened').length, advance: document.querySelector('#advanceBar').innerText, p: window.__prism.S.propagate }));
  assert(prop.n >= 1, '没有高亮受影响的后续推论');
  assert(prop.advance.includes('若此不成立'), '推进条没有反事实说明');
  assert(prop.p && (prop.p.collapsed + prop.p.weakened) >= 1, '传播结果为空');
  await page.screenshot({ path: `${SHOT}/issue23-propagate.png`, fullPage: true });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  assert(await page.locator('.prop-collapsed,.prop-weakened').count() === 0, 'Esc 没有清除高亮');
});

await step('扫描版 PDF：给出人话提示，不崩溃', async () => {
  await page.setInputFiles('#pdfInput', FIX('blank.pdf'));
  await page.waitForFunction(() => document.querySelector('#flowScroll').innerText.includes('没有可提取的文字'), { timeout: 20000 });
  assert((await page.locator('#flowScroll').innerText()).includes('扫描件'), '没有提示扫描件');
  await page.screenshot({ path: `${SHOT}/issue23-scanned.png`, fullPage: true });
});

await step('请求体 < 1 MiB、无页面错误', async () => {
  const max = Math.max(0, ...focusBodies);
  assert(max > 0, '没有记录到构图请求');
  assert(max < 1048576, `请求体 ${max} 超过 1 MiB`);
  assert(pageErrors.length === 0, 'pageerror: ' + pageErrors.join(' | '));
  assert(consoleErrors.length === 0, 'console: ' + consoleErrors.join(' | '));
  console.log(`  请求体最大值 ${max} bytes；15 段耗时 ${times.join(',')} ms`);
});

console.log(`\nPDF E2E: ${passed} passed, ${failed.length} failed`);
await browser.close();
if (failed.length) process.exit(1);
