import { chromium } from 'playwright';
import path from 'path';
import { fileURLToPath } from 'url';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const BASE = process.env.BASE_URL || 'http://127.0.0.1:8787';
const OFF = process.env.OFF === '1';
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
await page.goto(BASE + (OFF ? '?prefetch=0' : ''), { waitUntil: 'domcontentloaded' });
await page.waitForSelector('#composerInput');
await page.setInputFiles('#pdfInput', path.join(HERE, 'fixtures', 'long-tech.pdf'));
await page.waitForFunction(() => document.querySelectorAll('.para-item.pending').length >= 4, { timeout: 30000 });
const times = [];
for (let i = 1; i <= 15; i++) {
  const t = Date.now();
  await page.keyboard.press('Space');
  await page.waitForFunction((k) => document.querySelectorAll('.para-item:not(.pending)').length === k, i, { timeout: 30000 });
  times.push(Date.now() - t);
  await page.waitForTimeout(450);
}
const info = await page.evaluate(() => {
  const S = window.__prism.S;
  const hits = [...S.states.values()].filter((s) => s.prefetch_hit).length;
  return { pf: S.prefetchStats, hits, mode: S.states.get(S.round) && S.states.get(S.round).mode };
});
const sorted = [...times].sort((a, b) => a - b);
const p50 = sorted[Math.floor(sorted.length / 2)];
const mean = Math.round(times.reduce((a, b) => a + b, 0) / times.length);
console.log(JSON.stringify({ off: OFF, times, p50, mean, hits: info.hits, pf: info.pf, mode: info.mode }));
await browser.close();
