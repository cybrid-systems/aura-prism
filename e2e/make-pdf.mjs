import { chromium } from 'playwright';
import fs from 'fs';

const chapters = [
  ['第一章 分布式缓存的基本问题', '缓存一致性'],
  ['第二章 一致性模型', '线性一致性'],
  ['第三章 失效与更新协议', '写穿与写回'],
  ['第四章 并发与版本控制', '版本向量'],
  ['第五章 观测与故障恢复', '可观测性'],
  ['第六章 分片与热点治理', '热点键'],
  ['第七章 多副本协调', '租约'],
  ['第八章 持久化与重放', '日志重放'],
  ['第九章 成本与延迟取舍', '尾延迟'],
  ['第十章 工程落地清单', '一致性预算'],
];
const bodies = [
  '缓存不是数据库的副本，而是一份带有时间假设的快速视图。只要请求命中缓存，系统就暂时相信这份视图仍然有效；一旦假设被打破，用户就会看到旧值。',
  '一致性讨论的核心不是让所有节点永远相同，而是明确在什么时间窗口内允许不同，以及由谁负责收敛。没有时间边界的“最终一致”只是把问题推迟给调用方。',
  '写穿协议在更新数据库的同时更新缓存，读路径简单，但写路径会放大失败面。写回协议把更新留给后台，延迟更低，却要求持久化队列承担重放与去重。',
  '版本向量用一组计数器描述每个节点的写入历史。两个版本不可比较时，系统必须保留冲突而不是随意覆盖；可比较时，较新的版本可以安全胜出。',
  '租约把“我仍然有效”变成一个有截止时间的承诺。持有租约的节点在到期前可以拒绝旧写入，但时钟漂移与网络分区会让租约边界变得模糊。',
  '热点键会把一致性压力集中到单个分片。分片副本越多，读取越容易并行，写入需要协调的参与者越多，尾部延迟也越难控制。',
  '失效通知是尽力而为的。通知丢失、乱序或重复都应当被视为正常事件，因此缓存层必须能通过版本号或重新读取来自行修复。',
  '观测一致性不能只看命中率。命中率上升可能意味着缓存保存了更多旧值；真正需要观察的是陈旧读比例、收敛时间与冲突重试次数。',
  '故障恢复时，最先恢复的节点往往拥有最旧的视图。系统需要把恢复过程纳入版本协议，而不是假设恢复后的节点天然可信。',
  '工程上最常见的错误，是把一致性级别写进文档却没有写进代码路径。调用方需要知道一次读可能返回多旧的数据，以及失败时应该重试还是放弃。',
];
const html = `<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<style>
@page { size: A4; margin: 16mm 16mm 18mm; }
body { font-family: "Noto Serif CJK SC", "Songti SC", serif; font-size: 10.5pt; line-height: 1.72; color: #222; }
.page { page-break-after: always; }
.page:last-child { page-break-after: auto; }
h1 { font-size: 18pt; margin: 0 0 8mm; }
h2 { font-size: 13pt; margin: 6mm 0 3mm; }
p { margin: 0 0 3.2mm; text-align: justify; }
.foot { margin-top: 6mm; font-size: 8pt; color: #888; text-align: right; }
</style><body>
${Array.from({ length: 30 }, (_, i) => {
  const ch = Math.floor(i / 3), sec = i % 3 + 1;
  const [title, topic] = chapters[ch];
  const ps = Array.from({ length: 2 }, (_, k) => {
    const b = bodies[(i * 2 + k) % bodies.length];
    const c = bodies[(i * 2 + k + 3) % bodies.length];
    return `<p>${b}${c}本节以${topic}为例，讨论第 ${sec}.${k + 1} 个工程判断：先写清楚允许的陈旧窗口，再选择协议与观测指标。</p>`;
  }).join('');
  const head = sec === 1 ? `<h1>${title}</h1>` : '';
  return `<section class="page">${head}<h2>${sec} ${topic}的边界</h2>${ps}<div class="foot">第 ${i + 1} 页 · 合成技术长文</div></section>`;
}).join('')}
</body></html>`;
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage();
await page.setContent(html, { waitUntil: 'load' });
fs.mkdirSync('fixtures', { recursive: true });
await page.pdf({ path: 'fixtures/long-tech.pdf', format: 'A4', printBackground: true, outline: true, preferCSSPageSize: true });
await page.setContent('<html><body style="background:#fff"></body></html>');
await page.pdf({ path: 'fixtures/blank.pdf', format: 'A4' });
await browser.close();
console.log('wrote fixtures/long-tech.pdf and fixtures/blank.pdf');
