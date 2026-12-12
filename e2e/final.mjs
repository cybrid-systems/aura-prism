import { chromium } from 'playwright';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BASE_URL || 'http://127.0.0.1:8787';
const SHOT = process.env.E2E_SHOTS || 'e2e/screenshots';
fs.mkdirSync(SHOT, { recursive: true });
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const errors = [];
const eli5Posts = [];
let preheat = 0;
page.on('pageerror', (e) => errors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('request', (r) => {
  if (r.url().endsWith('/api/eli5')) eli5Posts.push(r.url());
  if (r.url().includes('/api/eli5/preheat')) preheat++;
});
let passed = 0;
const failed = [];
async function step(name, fn) {
  try { await fn(); passed++; console.log('✓ ' + name); }
  catch (e) { failed.push(name); console.log('✗ ' + name + ' :: ' + e.message); try { await page.screenshot({ path: `${SHOT}/final-fail-${passed}.png`, fullPage: true }); } catch {} }
}
function assert(c, m) { if (!c) throw new Error(m); }
async function waitPlain() { await page.waitForFunction(() => document.querySelector('#eli5Card .eli5-plain'), { timeout: 15000 }); }
async function blur() { await page.evaluate(() => { if (document.activeElement) document.activeElement.blur(); }); }

await page.goto(BASE, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#composerInput');

let beforeReload = null;
await step('30 页 PDF：首屏 <2s、15 段、3 章、折叠、0 重叠', async () => {
  const t0 = Date.now();
  await page.setInputFiles('#pdfInput', path.join(HERE, 'fixtures', 'long-tech.pdf'));
  await page.waitForFunction(() => document.querySelectorAll('.para-item.pending').length >= 4, { timeout: 30000 });
  assert(Date.now() - t0 < 2000, `首屏 ${Date.now() - t0}ms`);
  assert(!(await page.locator('#chapterRow').getAttribute('hidden')), '章节行不可见');
  await page.screenshot({ path: `${SHOT}/issue25-first.png`, fullPage: true });
  for (let i = 1; i <= 15; i++) {
    await page.keyboard.press('Space');
    await page.waitForFunction((k) => document.querySelectorAll('.para-item:not(.pending)').length === k, i, { timeout: 30000 });
    await page.waitForTimeout(120);
  }
  const d = await page.evaluate(() => {
    const S = window.__prism.S; const st = S.states.get(S.round);
    const boxes = [...document.querySelectorAll('[data-node-id]')].map((g) => g.getBoundingClientRect());
    let overlap = 0;
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i], b = boxes[j];
      if (a.x < b.x + b.width - 1 && b.x < a.x + a.width - 1 && a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1) overlap++;
    }
    return { round: S.round, chapters: [...new Set(st.nodes.map((n) => n.src && n.src.chapter).filter(Boolean))],
      mothers: document.querySelectorAll('[data-chapter]').length, nodes: document.querySelectorAll('[data-node-id]').length,
      overlap, flow: document.querySelector('#flowCount').textContent, pf: S.prefetchStats };
  });
  assert(d.round === 15, `round ${d.round}`);
  assert(d.chapters.length >= 3, `chapters ${d.chapters.length}`);
  assert(d.mothers >= 2, `mothers ${d.mothers}`);
  assert(d.overlap === 0, `overlap ${d.overlap}`);
  assert(d.pf && d.pf.hits >= 10, '预取命中不足');
  beforeReload = await page.evaluate(() => ({ nodes: document.querySelectorAll('[data-node-id]').length, mothers: document.querySelectorAll('[data-chapter]').length, marks: document.querySelectorAll('.eli5-mark').length }));
  await page.screenshot({ path: `${SHOT}/issue25-round15.png`, fullPage: true });
});

await step('E 解析当前 PDF 段：卡片带 p.N，原文依据可回跳', async () => {
  await blur();
  await page.keyboard.press('e');
  await waitPlain();
  const head = (await page.locator('#eli5Card').innerText()).match(/小白解析[^\n]*/)?.[0] || '';
  assert(/p\.\d+/.test(head), '卡片缺少 p.N：' + head);
  const ev = await page.locator('.eli5-ev mark').innerText();
  assert(ev.length >= 4, '缺少原文依据');
  await page.click('.eli5-ev'); await page.waitForTimeout(250);
  assert(await page.locator('.para-item .body mark').count() >= 1, '依据没有回跳高亮');
  await page.keyboard.press('Escape');
  await page.screenshot({ path: `${SHOT}/issue25-eli5.png`, fullPage: true });
});

await step('悬停段落 / 划词 / 点节点三种触发都可用', async () => {
  await page.hover('.para-item'); await page.click('.para-act'); await waitPlain();
  assert((await page.locator('#eli5Card').innerText()).includes('一句话大白话'), '悬停卡片不完整');
  await page.keyboard.press('Escape');
  await page.evaluate(() => {
    const body = document.querySelector('.para-item .body');
    const w = document.createTreeWalker(body, NodeFilter.SHOW_TEXT); const tn = w.nextNode();
    const r = document.createRange(); r.setStart(tn, 0); r.setEnd(tn, Math.min(4, tn.length));
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    body.closest('.para-item').dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });
  await page.waitForTimeout(200);
  assert(await page.locator('#eli5Bubble').isVisible(), '划词气泡没有出现');
  await page.click('[data-act=eli5-bubble]'); await waitPlain();
  await page.keyboard.press('Escape');
  await page.locator('[data-node-id]:not([data-chapter])').first().click();
  await page.waitForTimeout(200);
  assert(await page.locator('[data-act=eli5-node]').count() === 1, '节点旁没有小白解析');
  await page.locator('[data-act=eli5-node]').click(); await waitPlain();
  await page.keyboard.press('Escape');
});

await step('刷新恢复：页码/段落/图/折叠/解析标记与 PDF 句柄', async () => {
  const beforeCount = eli5Posts.length;
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__prism && window.__prism.S.round === 15, { timeout: 20000 });
  await page.waitForTimeout(1200);
  const d = await page.evaluate(() => {
    const S = window.__prism.S;
    return { round: S.round, nodes: document.querySelectorAll('[data-node-id]').length,
      mothers: document.querySelectorAll('[data-chapter]').length, marks: document.querySelectorAll('.eli5-mark').length,
      pdf: !!S.pdfDoc, loaded: S.pdfLoaded, flow: document.querySelector('#flowCount').textContent,
      toast: document.querySelector('#overlays').innerText, exp: [...S.expandedChapters] };
  });
  assert(d.round === 15 && d.flow.includes('15 段'), '阅读进度没有恢复：' + JSON.stringify(d));
  assert(d.pdf && d.loaded >= 9, 'PDF 句柄/页码没有恢复');
  assert(d.nodes === beforeReload.nodes, `图节点没有恢复：${d.nodes} ≠ ${beforeReload.nodes}`);
  assert(d.mothers === beforeReload.mothers, `折叠态没有恢复：${d.mothers} ≠ ${beforeReload.mothers}`);
  assert(d.marks >= 1, '解析标记没有恢复');
  assert(d.toast.includes('上次读到'), '没有「已回到上次读到的位置」提示');
  assert(eli5Posts.length === beforeCount, '刷新后仍请求了 LLM');
  await page.screenshot({ path: `${SHOT}/issue25-restored.png`, fullPage: true });
});

await step('E 缓存秒开且输入框聚焦时不误触发；Esc / ⌘I', async () => {
  await page.keyboard.press('e'); await page.waitForTimeout(300);
  assert(!(await page.locator('#eli5Card').isVisible()), '输入框聚焦时 E 误触发');
  await blur();
  const before = eli5Posts.length;
  await page.keyboard.press('e'); await waitPlain();
  assert(eli5Posts.length === before, '缓存打开仍请求了 /api/eli5');
  await page.keyboard.press('Escape');
  assert(!(await page.locator('#eli5Card').isVisible()), 'Esc 没有关闭浮层');
  await page.keyboard.press('Meta+i');
  assert(await page.locator('#debugDrawer.open').count() === 1, '⌘I 没有打开调试');
  await page.keyboard.press('Escape');
  assert(await page.locator('#debugDrawer.open').count() === 0, 'Esc 没有关闭调试');
});

await step('无页面错误；离线不请求预热', async () => {
  assert(preheat === 0, '离线模式请求了预热');
  assert(errors.length === 0, 'pageerror: ' + errors.join(' | '));
});

console.log(`\nFINAL E2E: ${passed} passed, ${failed.length} failed`);
await browser.close();
if (failed.length) process.exit(1);
