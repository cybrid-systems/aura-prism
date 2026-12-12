import { chromium } from 'playwright';
import fs from 'fs';

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8787';
const SHOT = process.env.E2E_SHOTS || 'e2e/screenshots';
fs.mkdirSync(SHOT, { recursive: true });
const example = await (await fetch(BASE + '/api/focus/example')).json();
const paragraphs = example.paragraphs || [];
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
const pageErrors = [];
const consoleErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });

let passed = 0;
const failed = [];
async function step(name, fn) {
  try { await fn(); passed++; console.log('✓ ' + name); }
  catch (e) {
    failed.push(name);
    console.log('✗ ' + name + ' :: ' + e.message);
    try { await page.screenshot({ path: `${SHOT}/fail-${passed}.png`, fullPage: true }); } catch {}
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
async function waitItems(n) {
  await page.waitForFunction((k) => document.querySelectorAll('.para-item').length === k, n, { timeout: 20000 });
  await page.waitForTimeout(500);
}
async function append(text, n) {
  await page.fill('#composerInput', text);
  await page.click('#appendBtn');
  await waitItems(n);
}
async function auditGraph(label) {
  const titles = (await page.locator('.node-title').allTextContents()).map((t) => t.trim());
  const bad = titles.filter((t) => [...t].length < 6 || [...t].length > 18);
  assert(bad.length === 0, `${label} 存在非 6-18 字节点：${bad.join(' / ')}`);
  const boxes = [];
  for (const el of await page.locator('[data-node-id]').all()) {
    const r = await el.boundingBox();
    if (r) boxes.push(r);
  }
  for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) {
    const a = boxes[i], b = boxes[j];
    assert(!(a.x < b.x + b.width - 1 && b.x < a.x + a.width - 1 && a.y < b.y + b.height - 1 && b.y < a.y + a.height - 1),
      `${label} 节点重叠：${i} 与 ${j}`);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert(overflow <= 2, `${label} 横向溢出 ${overflow}px`);
  return titles.length;
}

await page.goto(BASE, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#composerInput', { timeout: 15000 });
await page.waitForTimeout(400);

await step('首屏只有两栏：文章流 + 理解图', async () => {
  assert(await page.locator('.flow-pane').count() === 1, '缺少文章流');
  assert(await page.locator('.graph-pane').count() === 1, '缺少理解图');
  assert(await page.locator('.scene-card').count() === 0, '仍有场景卡片');
  const text = await page.locator('.workspace').innerText();
  for (const noise of ['论文精读', 'PDF', '导出', '工作区', '门禁', 'EDSL', '双文', '对话阅读', '假设沙盒']) {
    assert(!text.includes(noise), `主视线仍有：${noise}`);
  }
  await page.screenshot({ path: `${SHOT}/01-empty.png`, fullPage: true });
});

await step('逐段贴入 8 段：短句节点、增量生长、无重叠', async () => {
  for (let i = 0; i < paragraphs.length; i++) {
    await append(paragraphs[i], i + 1);
    if (i === 0) {
      assert((await page.locator('[data-node-id]').count()) >= 2, '第 1 段节点太少');
      await page.screenshot({ path: `${SHOT}/02-round1.png`, fullPage: true });
    }
    if (i === 3) {
      assert((await page.locator('[data-node-id]').count()) >= 8, '第 4 段图没有长起来');
      await page.screenshot({ path: `${SHOT}/03-round4.png`, fullPage: true });
    }
  }
  await page.waitForTimeout(500);
  const count = await auditGraph('第 8 段');
  assert(count >= 18, '第 8 段节点数量不足');
  assert((await page.locator('.advance-bar .tag').innerText()).includes('第8段'), '底部推进条缺失');
  await page.screenshot({ path: `${SHOT}/04-round8.png`, fullPage: true });
});

await step('点图高亮原文、浮出依据', async () => {
  const node = page.locator('[data-node-id]').nth(5);
  await node.click();
  await page.waitForTimeout(400);
  assert(await page.locator('.para-item.focus').count() === 1, '左侧没有高亮对应原文段');
  assert(await page.locator('#quoteTip.on').count() === 1, '节点旁没有浮出原文依据');
  await page.screenshot({ path: `${SHOT}/05-node-focus.png`, fullPage: true });
});

await step('点历史 #4 回放当时的图', async () => {
  const before = await page.locator('[data-node-id]').count();
  await page.locator('[data-act=para][data-round="4"]').click();
  await page.waitForTimeout(500);
  assert((await page.locator('#advanceBar').innerText()).includes('回看'), '没有回看提示');
  const at4 = await page.locator('[data-node-id]').count();
  assert(at4 < before, '历史图没有切回第 4 段状态');
  assert(await page.locator('.para-item.future').count() === 4, '历史段落没有区分已读/未来');
  await page.screenshot({ path: `${SHOT}/06-history4.png`, fullPage: true });
});

await step('⌘I 调试信息、撤回与清空', async () => {
  await page.keyboard.press('Meta+i');
  assert(await page.locator('#debugDrawer.open').count() === 1, '⌘I 没有打开调试抽屉');
  assert((await page.locator('#debugBody').innerText()).includes('round'), '调试抽屉没有运行信息');
  await page.keyboard.press('Escape');
  assert(await page.locator('#debugDrawer.open').count() === 0, 'Esc 没有关闭调试抽屉');
  await page.click('#undoBtn');
  await waitItems(7);
  assert(await page.locator('[data-node-id]').count() < 25, '撤回后图没有回退');
  await page.click('#resetBtn');
  await waitItems(0);
  assert((await page.locator('#flowCount').innerText()).includes('0'), '清空后段数不为 0');
});

await step('窄屏无横向溢出', async () => {
  await page.setViewportSize({ width: 760, height: 900 });
  await append(paragraphs[0], 1);
  await page.waitForTimeout(400);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert(overflow <= 2, `窄屏横向溢出 ${overflow}px`);
  await page.screenshot({ path: `${SHOT}/07-mobile.png`, fullPage: true });
});

await step('无页面错误 / 控制台错误', async () => {
  assert(pageErrors.length === 0, 'pageerror: ' + pageErrors.join(' | '));
  assert(consoleErrors.length === 0, 'console: ' + consoleErrors.join(' | '));
});

console.log(`\nE2E: ${passed} passed, ${failed.length} failed`);
await browser.close();
if (failed.length) process.exit(1);
