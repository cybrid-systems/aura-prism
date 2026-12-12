import { chromium } from 'playwright';
import fs from 'fs';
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
  catch (e) { failed.push(name); console.log('✗ ' + name + ' :: ' + e.message); try { await page.screenshot({ path: `${SHOT}/eli5-fail-${passed}.png`, fullPage: true }); } catch {} }
}
function assert(c, m) { if (!c) throw new Error(m); }
async function waitPlain() { await page.waitForFunction(() => document.querySelector('#eli5Card .eli5-plain'), { timeout: 15000 }); }

await page.goto(BASE, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#composerInput');
await page.fill('#composerInput', '缓存一致性是指多个副本在读写之后仍然收敛到同一份视图。如果版本向量无法排序，系统就必须保留冲突，而不是随意覆盖。');
await page.click('#appendBtn');
await page.waitForSelector('.para-item');

await step('悬停段落 → 解析这段：卡片四层结构 + 原文依据', async () => {
  await page.hover('.para-item');
  await page.click('.para-act');
  await waitPlain();
  const text = await page.locator('#eli5Card').innerText();
  assert(text.includes('一句话大白话'), '缺少大白话');
  assert(text.includes('原文给出的解释是') || text.includes('这一段的意思是'), '缺少原文释义');
  assert(text.includes('它在本文里起什么作用'), '缺少本文作用');
  assert(text.includes('原文依据'), '缺少原文依据');
  assert(text.includes('通俗类比') || text.includes('离线基础模式暂不生成生活类比'), '缺少类比区');
  const ev = await page.locator('.eli5-ev mark').innerText();
  const para = await page.locator('.para-item .body').innerText();
  assert(para.includes(ev), '原文依据没有逐字命中段落');
  assert(await page.locator('.eli5-mark').count() === 1, '解析后段落没有小标记');
  await page.screenshot({ path: `${SHOT}/issue24-card.png`, fullPage: true });
});

await step('再浅一层到 depth 3，按钮禁用', async () => {
  await page.click('[data-act=eli5-deeper]'); await waitPlain();
  await page.click('[data-act=eli5-deeper]'); await waitPlain();
  assert(await page.locator('[data-act=eli5-deeper]').isDisabled(), 'depth 3 按钮未禁用');
  assert((await page.locator('[data-act=eli5-deeper]').innerText()).includes('最浅'), '缺少最浅提示');
});

await step('原文依据回跳并高亮', async () => {
  await page.click('.eli5-ev');
  await page.waitForTimeout(250);
  assert(await page.locator('.para-item .body mark').count() >= 1, '原文没有高亮');
});

await step('关闭再打开直接命中本地缓存，不重复请求', async () => {
  const before = eli5Posts.length;
  await page.keyboard.press('Escape');
  await page.hover('.para-item'); await page.click('.para-act'); await waitPlain();
  assert(eli5Posts.length === before, '缓存命中仍请求了 /api/eli5');
});

await step('划词「说人话」：术语卡片 + 换个例子驱动透镜 + 已懂标记', async () => {
  await page.keyboard.press('Escape');
  await page.evaluate(() => {
    const body = document.querySelector('.para-item .body');
    const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT);
    const tn = walker.nextNode();
    const r = document.createRange(); r.setStart(tn, 0); r.setEnd(tn, Math.min(5, tn.length));
    const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    body.closest('.para-item').dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
  });
  await page.waitForTimeout(200);
  assert(await page.locator('#eli5Bubble').isVisible(), '划词气泡没有出现');
  await page.click('[data-act=eli5-bubble]'); await waitPlain();
  assert((await page.locator('#eli5Card').innerText()).includes('缓存一致性'), '划词术语没有进入卡片');
  assert(await page.locator('[data-act=eli5-known]').count() === 1, '术语卡片缺少已懂操作');
  await page.click('[data-act=eli5-variant]'); await waitPlain();
  await page.click('[data-act=eli5-known]'); await page.waitForTimeout(200);
  await page.keyboard.press('Meta+i'); await page.waitForTimeout(200);
  const lens = (await page.locator('#debugBody').innerText()).match(/\(reader-lens[^\n]*/)?.[0] || '';
  assert(/life\s+2/.test(lens), '换个例子没有提升 life 类比权重：' + lens);
  assert(lens.includes('缓存一致性'), '已懂术语没有进入 known-terms：' + lens);
  await page.screenshot({ path: `${SHOT}/issue24-lens.png`, fullPage: true });
});

await step('透镜可编辑、可重置，重置后恢复默认', async () => {
  if (!(await page.locator('#debugDrawer.open').count())) await page.keyboard.press('Meta+i');
  await page.locator('[data-act=lens-edit]').scrollIntoViewIfNeeded();
  await page.click('[data-act=lens-edit]');
  await page.fill('#lensTextArea', '(reader-lens (analogy-domains (engineering 5) (life 1) (finance 0)) (known-terms "幂等") (depth-preference 2) (feedback-count 9))');
  await page.click('[data-act=lens-save]'); await page.waitForTimeout(200);
  let lens = (await page.locator('#debugBody').innerText()).match(/\(reader-lens[^\n]*/)?.[0] || '';
  assert(/engineering\s+5/.test(lens) && lens.includes('幂等'), '透镜编辑未生效');
  await page.click('[data-act=lens-reset]'); await page.waitForTimeout(200);
  lens = (await page.locator('#debugBody').innerText()).match(/\(reader-lens[^\n]*/)?.[0] || '';
  assert(/engineering\s+1/.test(lens) && /feedback-count 0/.test(lens), '重置未恢复默认：' + lens);
  await page.keyboard.press('Meta+i');
});

await step('点图节点 → 小白解析（段落模式）', async () => {
  await page.locator('[data-node-id]').first().click();
  await page.waitForTimeout(250);
  assert(await page.locator('[data-act=eli5-node]').count() === 1, '节点旁没有小白解析');
  await page.locator('[data-act=eli5-node]').click();
  await waitPlain();
  const text = await page.locator('#eli5Card').innerText();
  assert(text.includes('这一段的意思是') || text.includes('原文没有直接解释'), '节点卡片没有段落释义');
});

await step('离线不发起 LLM 预热，无页面错误', async () => {
  assert(preheat === 0, '离线模式仍请求了预热门禁');
  assert(errors.length === 0, 'pageerror: ' + errors.join(' | '));
});

console.log(`\nELI5 E2E: ${passed} passed, ${failed.length} failed`);
await browser.close();
if (failed.length) process.exit(1);
