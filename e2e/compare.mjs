import { chromium } from 'playwright';
import path from 'path';
import { fileURLToPath } from 'url';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BASE_URL || 'http://127.0.0.1:8787';
const browser = await chromium.launch({ headless: true });
async function run(off) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await page.goto(BASE + (off ? '?prefetch=0' : ''), { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#composerInput');
  await page.setInputFiles('#pdfInput', path.join(HERE, 'fixtures', 'long-tech.pdf'));
  await page.waitForFunction(() => document.querySelectorAll('.para-item.pending').length >= 4, { timeout: 30000 });
  for (let i = 1; i <= 15; i++) {
    await page.keyboard.press('Space');
    await page.waitForFunction((k) => document.querySelectorAll('.para-item:not(.pending)').length === k, i, { timeout: 30000 });
    await page.waitForTimeout(150);
  }
  const d = await page.evaluate(() => {
    const s = window.__prism.S; const st = s.states.get(s.round);
    return { round: s.round, nodes: st.nodes.map((n) => ({ id: n.id, title: n.title, primary: !!n.primary, page: n.src && n.src.page })),
             relations: st.relations.map((r) => ({ from: r.from, to: r.to, type: r.type, label: r.label })), pf: s.prefetchStats };
  });
  await page.close();
  return d;
}
const off = await run(true);
const on = await run(false);
const same = JSON.stringify(off.nodes) === JSON.stringify(on.nodes) && JSON.stringify(off.relations) === JSON.stringify(on.relations);
console.log(JSON.stringify({ same, offHits: off.pf && off.pf.hits, onHits: on.pf && on.pf.hits, nodes: on.nodes.length, relations: on.relations.length }));
await browser.close();
if (!same) process.exit(1);
