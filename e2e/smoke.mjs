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
  await page.waitForTimeout(450);
}
async function append(text, n) {
  await page.fill('#composerInput', text);
  await page.click('#appendBtn');
  await waitItems(n);
}
async function graphData() {
  return page.evaluate(() => {
    const nodes = [...document.querySelectorAll('[data-node-id]')].map((g) => {
      const r = g.getBoundingClientRect();
      return {
        id: g.dataset.nodeId,
        primary: g.classList.contains('spine-node'),
        title: g.querySelector('.node-title')?.textContent?.trim() || '',
        x: r.x, y: r.y, w: r.width, h: r.height,
      };
    });
    return {
      nodes,
      edges: document.querySelectorAll('.spine-edge,.support-edge').length,
      spineLabels: [...document.querySelectorAll('.spine-label')].map((t) => t.textContent.trim()),
      supportLabels: [...document.querySelectorAll('.support-label')].map((t) => t.textContent.trim()),
      core: document.querySelector('#coreTitle')?.textContent?.trim() || '',
      question: document.querySelector('#coreSub')?.textContent?.trim() || '',
      note: document.querySelector('#modeNote')?.textContent?.trim() || '',
    };
  });
}
function offlineNote(note) { return note.includes('离线基础模式') || note.includes('DeepSeek Flash'); }
function sentenceBad(t) {
  const n = [...t].length;
  return n < 8 || n > 60 || t.includes('…') || t.includes('...') || !/[。！？]$/.test(t);
}
async function auditRound(label, expectedRound) {
  const d = await graphData();
  const primaries = d.nodes.filter((n) => n.primary);
  assert(primaries.length === expectedRound, `${label} 应有 ${expectedRound} 条主结论，实际 ${primaries.length}`);
  for (let r = 1; r <= expectedRound; r++) {
    const inRound = d.nodes.filter((n) => Number((/^p(\d+)-/.exec(n.id) || [])[1]) === r);
    assert(inRound.length >= 1 && inRound.length <= 2, `${label} 第 ${r} 段新增 ${inRound.length} 个节点（应为 1–2）`);
    assert(inRound.filter((n) => n.primary).length === 1, `${label} 第 ${r} 段主结论数量不为 1`);
  }
  const bad = d.nodes.filter((n) => sentenceBad(n.title));
  assert(bad.length === 0, `${label} 存在碎句/截断：${bad.map((n) => n.title).join(' / ')}`);
  if (!d.note.includes('DeepSeek Flash')) {
    const outside = d.nodes.filter((n) => {
      const r = Number((/^p(\d+)-/.exec(n.id) || [])[1]);
      const p = paragraphs[r - 1] || '';
      return !p.includes(n.title.replace(/[。！？；]$/, ''));
    });
    assert(outside.length === 0, `${label} 离线节点不是原文完整句：${outside.map((n) => n.title).join(' / ')}`);
  }
  for (let i = 0; i < d.nodes.length; i++) for (let j = i + 1; j < d.nodes.length; j++) {
    const a = d.nodes[i], b = d.nodes[j];
    assert(!(a.x < b.x + b.w - 1 && b.x < a.x + a.w - 1 && a.y < b.y + b.h - 1 && b.y < a.y + a.h - 1),
      `${label} 节点重叠：${a.id} 与 ${b.id}`);
  }
  const ys = primaries.map((n) => n.y);
  for (let i = 1; i < ys.length; i++) assert(ys[i] > ys[i - 1] + 4, `${label} 主结论没有自上而下排列`);
  assert(d.edges === d.nodes.length - 1, `${label} 连线数 ${d.edges} 应为节点数-1（只允许主链+短支撑）`);
  assert(d.spineLabels.length === expectedRound - 1, `${label} 主链标签数量不对`);
  const allowed = ['因此推出', '但转折在于', '换成类比', '举例说明', '前提是', '提出问题', '接着推进'];
  assert(d.spineLabels.every((t) => allowed.includes(t)), `${label} 主链标签不自然：${d.spineLabels.join(' / ')}`);
  assert(d.nodes.length - primaries.length === d.supportLabels.length, `${label} 支撑标签数量不对`);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert(overflow <= 2, `${label} 横向溢出 ${overflow}px`);
  return d;
}

await page.goto(BASE, { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#composerInput', { timeout: 15000 });
await page.waitForTimeout(400);

await step('首屏只有两栏 + 固定核心主旨卡 + 诚实离线提示', async () => {
  assert(await page.locator('.flow-pane').count() === 1, '缺少文章流');
  assert(await page.locator('.graph-pane').count() === 1, '缺少理解图');
  assert(await page.locator('#coreCard').count() === 1, '缺少核心主旨卡');
  assert((await page.locator('#coreTitle').innerText()).includes('贴入第一段'), '核心主旨卡没有初始提示');
  const note = await page.locator('#modeNote').innerText();
  assert(offlineNote(note), '没有诚实提示当前模式：' + note);
  const text = await page.locator('.workspace').innerText();
  for (const noise of ['论文精读', 'PDF', '导出', '工作区', '门禁', 'EDSL', '双文', '对话阅读', '假设沙盒']) {
    assert(!text.includes(noise), `主视线仍有：${noise}`);
  }
  await page.screenshot({ path: `${SHOT}/01-empty.png`, fullPage: true });
});

let core1 = '', core4 = '', core8 = '';
await step('逐段贴入 8 段：完整句、1–2 节点、单主线', async () => {
  for (let i = 0; i < paragraphs.length; i++) {
    await append(paragraphs[i], i + 1);
    const d = await auditRound(`第 ${i + 1} 段`, i + 1);
    if (i === 0) {
      core1 = d.core;
      assert(d.nodes.length <= 2, '第 1 段节点超过 2 个');
      await page.screenshot({ path: `${SHOT}/issue27-round1.png`, fullPage: true });
      await page.locator('.graph-pane').screenshot({ path: `${SHOT}/issue27-round1-right.png` });
    }
    if (i === 3) {
      core4 = d.core;
      await page.screenshot({ path: `${SHOT}/issue27-round4.png`, fullPage: true });
      await page.locator('.graph-pane').screenshot({ path: `${SHOT}/issue27-round4-right.png` });
    }
    if (i === 7) {
      core8 = d.core;
      await page.screenshot({ path: `${SHOT}/issue27-round8.png`, fullPage: true });
      await page.locator('.graph-pane').screenshot({ path: `${SHOT}/issue27-round8-right.png` });
    }
  }
  assert(new Set([core1, core4, core8]).size >= 2, '核心主旨没有随段落演进');
  assert((await page.locator('#coreSub').innerText()).includes('为什么试探如此重要'), '没有保留作者在回答的问题');
  assert((await page.locator('.advance-bar .tag').innerText()).includes('第8段'), '底部推进条缺失');
});

await step('点图高亮原文、浮出完整句依据', async () => {
  const node = page.locator('[data-node-id]').nth(5);
  await node.click();
  await page.waitForTimeout(350);
  assert(await page.locator('.para-item.focus').count() === 1, '左侧没有高亮对应原文段');
  assert(await page.locator('#quoteTip.on').count() === 1, '节点旁没有浮出原文依据');
  const tip = await page.locator('#quoteTip').innerText();
  assert(tip.length >= 12 && !tip.includes('…'), '原文依据不是完整句：' + tip);
  await page.screenshot({ path: `${SHOT}/05-node-focus.png`, fullPage: true });
});

await step('点历史 #4 回放当时的图与核心主旨', async () => {
  const before = await page.locator('[data-node-id]').count();
  await page.locator('[data-act=para][data-round="4"]').click();
  await page.waitForTimeout(450);
  assert((await page.locator('#advanceBar').innerText()).includes('回看'), '没有回看提示');
  const at4 = await page.locator('[data-node-id]').count();
  assert(at4 < before, '历史图没有切回第 4 段状态');
  assert((await page.locator('#coreTitle').innerText()).trim() === core4, '历史核心主旨没有回放');
  assert(await page.locator('.para-item.future').count() === 4, '历史段落没有区分已读/未来');
  await page.screenshot({ path: `${SHOT}/06-history4.png`, fullPage: true });
});

await step('⌘I 调试信息、撤回与清空', async () => {
  await page.keyboard.press('Meta+i');
  assert(await page.locator('#debugDrawer.open').count() === 1, '⌘I 没有打开调试抽屉');
  const dbg = await page.locator('#debugBody').innerText();
  assert(dbg.includes('round') && dbg.includes('core'), '调试抽屉没有核心构图信息');
  await page.keyboard.press('Escape');
  assert(await page.locator('#debugDrawer.open').count() === 0, 'Esc 没有关闭调试抽屉');
  await page.click('#undoBtn');
  await waitItems(7);
  assert(await page.locator('[data-node-id]').count() < 16, '撤回后图没有回退');
  await page.click('#resetBtn');
  await waitItems(0);
  assert((await page.locator('#flowCount').innerText()).includes('0'), '清空后段数不为 0');
});

await step('窄屏无横向溢出', async () => {
  await page.setViewportSize({ width: 760, height: 900 });
  await append(paragraphs[0], 1);
  await page.waitForTimeout(350);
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
