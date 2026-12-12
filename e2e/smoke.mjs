import { chromium } from 'playwright';
import fs from 'fs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8787';
const SHOT = process.env.E2E_SHOTS || 'e2e/screenshots';
const browser = await chromium.launch({ headless: true, acceptDownloads: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const pageErrors = [];
const consoleErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
fs.mkdirSync(SHOT, { recursive: true });
let passed = 0; const failed = [];
async function step(name, fn) {
  try { await fn(); passed++; console.log('✓ ' + name); }
  catch (e) { failed.push(name); console.log('✗ ' + name + ' :: ' + e.message); try { await page.screenshot({ path: `${SHOT}/fail-${passed}.png`, fullPage: true }); } catch {} }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
async function go(hash, wait = '.reader, .home') {
  await page.goto(BASE + hash, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector(wait, { timeout: 15000 });
  await page.waitForTimeout(200);
}
async function home() { await go('/#/'); }
async function viewName() { return (await page.locator('.view-name').innerText()).trim(); }
async function clickMenu(act) { await page.click('[data-act=menu]'); await page.click(`[data-act=${act}]`); }

await step('首屏：3 张场景卡片 + 无工程术语', async () => {
  await home();
  await page.waitForSelector('.scene-card', { timeout: 10000 });
  assert(await page.locator('.scene-card').count() === 3, '场景卡片数量不是 3');
  const text = await page.locator('body').innerText();
  assert(!text.includes('EDSL') && !text.includes('门禁'), '首屏出现工程术语');
  await page.screenshot({ path: `${SHOT}/01-home.png`, fullPage: true });
});

await step('论文精读：页、方法、实验表、页码回跳、假设推演', async () => {
  await go('/#/read/paper-attention');
  assert((await viewName()) === '论文精读', '未默认论文精读');
  const rows = page.locator('.result-table tbody tr, .result-table tr').filter({ hasNot: page.locator('th') });
  assert(await rows.count() >= 6, '实验结果行不足');
  assert(await page.locator('.flow-step').count() >= 3, '方法步骤不足');
  await page.locator('.flow-title').first().click();
  await page.waitForSelector('.para.hl', { timeout: 5000 });
  await page.locator('.result-table button.pagebadge').first().click();
  await page.waitForSelector('.para.hl');
  await page.locator('[data-act=toggle-node]').first().click();
  await page.waitForTimeout(300);
  assert((await page.locator('.canvas-body').innerText()).includes('假设推演'), '缺少假设推演卡片');
  await page.screenshot({ path: `${SHOT}/02-paper.png`, fullPage: true });
});

await step('缓存样例：机制沙盒滑块实时更新', async () => {
  await go('/#/read/cache-consistency');
  assert((await viewName()) === '机制沙盒', '未按推荐进入机制沙盒');
  const slider = page.locator('.card[data-m] input[type=range]').first();
  assert(await slider.count() === 1, '没有滑块');
  const before = await page.locator('.card[data-m] .val').first().innerText();
  await slider.evaluate((el) => { el.value = String(Number(el.max) / 2); el.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.waitForTimeout(150);
  const after = await page.locator('.card[data-m] .val').first().innerText();
  assert(before !== after, '滑块未改变数值');
});

await step('视图切换、缩略导航、三档缩放、节点回跳与撤回推演', async () => {
  await page.click('[data-act=view-menu]');
  await page.click('.view-menu [data-view=arguments]');
  await page.waitForTimeout(200);
  assert(await page.locator('.minimap').count() === 1, '缺少缩略导航');
  await page.click('[data-act=graph-zoom][data-dir="1"]');
  assert((await page.locator('.graph-inner').getAttribute('style')).includes('1.15'), '缩放未生效');
  const box = await page.locator('.minimap').boundingBox();
  await page.mouse.click(box.x + box.width * 0.8, box.y + box.height * 0.7);
  await page.waitForTimeout(150);
  assert(await page.locator('#graphScroll').evaluate((el) => el.scrollLeft + el.scrollTop) > 0, '缩略导航未滚动');
  for (const z of ['0', '1', '2']) { await page.click(`[data-act=zoom][data-z="${z}"]`); await page.waitForTimeout(80); }
  await page.locator('[data-act=node]').first().click({ force: true });
  await page.waitForSelector('.para.hl');
  await page.locator('[data-act=toggle-node]').first().click();
  await page.waitForTimeout(250);
  assert((await page.locator('.canvas-body').innerText()).includes('撤回推演'), '缺少撤回推演');
  await page.screenshot({ path: `${SHOT}/03-graph.png`, fullPage: true });
});

await step('两文对照：内容冲突与版本差异', async () => {
  await go('/#/read/monolith-first?scene=compare&view=compare');
  await page.waitForSelector('#dA');
  await page.waitForTimeout(500);
  assert((await page.locator('.canvas-body').innerText()).includes('冲突'), '内容对照无冲突摘要');
  await page.selectOption('#diffMode', 'version');
  await page.waitForTimeout(700);
  assert((await page.locator('.canvas-body').innerText()).includes('版本差异'), '版本差异未显示');
  await page.screenshot({ path: `${SHOT}/04-compare.png`, fullPage: true });
});

await step('粘贴编译（离线）与时间线推荐', async () => {
  await home();
  await page.click('[data-act=paste]');
  await page.fill('#pasteTitle', 'E2E 时间线测试');
  await page.fill('#pasteText', '首先，团队只做单体应用。\n\n随后流量增长，边界开始稳定。\n\n最终团队按业务边界拆出服务。\n\n因此拆分时机比拆分本身更重要。');
  await page.click('[data-act=paste-submit]');
  await page.waitForSelector('.topbar .doc-title .t', { timeout: 15000 });
  assert((await page.locator('.topbar .doc-title .t').innerText()).includes('E2E 时间线测试'), '粘贴编译标题不对');
  assert((await viewName()) === '时间线', '未推荐时间线');
  await page.locator('.tl-item').first().click();
  await page.waitForSelector('.para.hl');
});

await step('逐段伴读：推进、已读/未读、历史回看', async () => {
  await go('/#/read/deep-reading?scene=guided&view=guided');
  await page.waitForSelector('.para.current', { timeout: 10000 });
  const p1 = await page.locator('.para.current').getAttribute('data-para-n');
  await page.keyboard.press('j');
  await page.waitForTimeout(500);
  const p2 = await page.locator('.para.current').getAttribute('data-para-n');
  assert(Number(p2) > Number(p1), 'j 未推进当前段');
  await page.keyboard.press('j');
  await page.waitForTimeout(400);
  await page.keyboard.press('k');
  await page.waitForTimeout(400);
  assert((await page.locator('.canvas-body').innerText()).includes('正在回看'), '未显示回看状态');
  await page.locator('[data-act=read-current]').click();
  await page.waitForTimeout(300);
  assert((await page.locator('.canvas-body').innerText()).includes('第 3 / '), '未回到当前进度');
  await page.screenshot({ path: `${SHOT}/05-guided.png`, fullPage: true });
});

await step('对话式分段：两轮输入、冲突高亮、回看与撤回', async () => {
  await home();
  await page.click('[data-act=new-session]');
  await page.waitForSelector('#chatInput');
  await page.fill('#chatInput', '我认为应该先测量再优化，缓存也一样。');
  await page.press('#chatInput', 'Enter');
  await page.waitForSelector('.chat-msg.system[data-turn="1"]', { timeout: 15000 });
  await page.fill('#chatInput', '然而这条结论并不成立，因为样本存在偏差。');
  await page.press('#chatInput', 'Enter');
  await page.waitForSelector('.chat-msg.system[data-turn="2"]', { timeout: 15000 });
  assert((await page.locator('.canvas-body').innerText()).includes('冲突') || (await page.locator('.canvas-body').innerText()).includes('反驳'), '对话未显示冲突');
  await page.locator('.chat-msg.system[data-turn="1"]').click();
  await page.waitForTimeout(300);
  assert((await page.locator('.canvas-body').innerText()).includes('正在回看第 1 轮'), '未回看对话快照');
  await page.locator('[data-act=session-current]').click();
  await page.waitForTimeout(300);
  await page.waitForSelector('[data-act=session-undo]');
  await page.locator('[data-act=session-undo]').click();
  await page.waitForFunction(() => document.querySelectorAll('.chat-msg.system[data-turn]').length === 1, null, { timeout: 8000 });
  await page.screenshot({ path: `${SHOT}/06-conversation.png`, fullPage: true });
});

await step('上传 PDF：浏览器端抽取、页码与原文高亮', async () => {
  await home();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('[data-act=pick]')]);
  await chooser.setFiles('e2e/fixtures/test-paper.pdf');
  await page.waitForSelector('.topbar .doc-title .t', { timeout: 20000 });
  await page.waitForTimeout(500);
  const pages = await page.locator('.source-pane .pagebadge').allInnerTexts();
  assert(pages.includes('p.2'), 'PDF 第 2 页未出现');
  await page.locator('[data-act=node]').first().click({ force: true });
  await page.waitForSelector('.para.hl');
});

await step('工作区保存/列表；窄屏无横向溢出', async () => {
  await go('/#/read/cache-consistency');
  await clickMenu('workspace-save');
  await page.waitForTimeout(800);
  await page.click('[data-act=menu]');
  await page.click('[data-act=workspace-open]');
  await page.waitForSelector('.workspace-modal');
  await page.waitForTimeout(700);
  assert(await page.locator('.ws-item').count() >= 1, '工作区没有快照');
  await page.locator('[data-act=close-workspace]').last().click();
  await page.setViewportSize({ width: 760, height: 900 });
  await go('/#/read/paper-attention');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  assert(overflow <= 2, '窄屏横向溢出 ' + overflow + 'px');
  await page.screenshot({ path: `${SHOT}/07-mobile.png`, fullPage: true });
});

await step('无页面错误 / 控制台错误', async () => {
  assert(pageErrors.length === 0, 'pageerror: ' + pageErrors.join(' | '));
  assert(consoleErrors.length === 0, 'console: ' + consoleErrors.join(' | '));
});

console.log(`\nE2E: ${passed} passed, ${failed.length} failed`);
await browser.close();
if (failed.length) process.exit(1);
