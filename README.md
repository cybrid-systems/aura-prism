# Aura-Prism · 逐段读懂一篇文章

**把一篇长随笔一段段贴进去，右侧长出一张真正帮你读懂整篇的理解图。**

主界面只做一件事：左边是你的文章流，右边是逐步生长的理解图。没有模式切换、上传向导、导出菜单或工程徽标。

## 核心场景

- **左栏：文章流**：已贴入的段落按 `#1`、`#2`… 排列；底部一个安静输入框，粘贴一段，按 `⌘↵` / `Ctrl+Enter` 或点「加入理解」。
- **右栏：一条阅读主线（Visual Reading Spine）**：顶部固定「核心主旨」卡；每段只长 1 条主结论 + 最多 1 条支撑，按 `1 → 2 → …` 自上而下排成一条主线，旧节点位置稳定。底部单行给出「本段推进」。
- **完整人话句子**：节点不是截断词组，而是一句主谓宾完整的结论；支撑节点更小、更淡，用短连线挂在本段主结论旁。主链只保留相邻段关系，不画跨段乱线。
- **超长 PDF 直接拖进来**：浏览器端用 PDF.js 惰性读前 2–3 页，段落带 `p.N` 页码；读到接近末尾才预取后续页。有目录时左栏顶部出现一行很淡的章节行，可跳转；没有目录不显示。
- **键盘一直读**：`↓` / `Space` 读下一段，`↑` 回看上一段，`E` 小白解析当前段（输入框聚焦时不触发），`Esc` 关闭浮层/调试，`⌘I` / `Ctrl+I` 开发者抽屉。
- **刷新不丢**：阅读进度、段落流、图谱（含章节折叠态）与小白解析标记保存在本地；刷新后直接回到上次读到的位置，并在「本段推进」条短暂显示一句「已回到上次读到的位置」，不弹恢复对话框。PDF 文件存 IndexedDB，图与已解析结果不重跑。
- **按需阅读辅助**：读过 3 章后可点「折叠早期章」把旧章节压成母节点，点母节点无损展开；节点多时出现「只看主干」；前提节点可点「若此前提不成立」，本地确定性高亮受动摇的后续推论（不调用 LLM）。
- **小白解析**：左栏划词浮出「说人话」、悬停段落出现「解析这段」、点右图节点出现「小白解析」。浮层依次给你一句话大白话、明确标注的「通俗类比」、它在本文里的作用、可点击回跳的原文依据；最多再浅两层。解析过的段落有极小圆点，再次打开直接读本地缓存。
- **Reader Lens**：你对「换个例子 / 我已懂了」的反馈会沉淀成一份本地纯数据 S-expr（类比领域权重、已懂术语、偏好深度），后续解释自动贴合；只在 `⌘I` 里可查看、编辑、重置。
- **点图看原文**：点节点，左侧滚动并高亮对应段落，节点旁浮出完整原文依据。
- **点段看演化**：点左侧任意 `#k`，右侧切回读到第 `k` 段时的图与核心主旨；`↑/↓` 也能前后回放。
- **最小操作**：撤回上一段、清空重开、一键试用 8 段原创长随笔。
- **两种模式都说实话**：离线时界面只写一句「离线基础模式 · 配置 DEEPSEEK_API_KEY 可开启深度语义构图」；有 Key 时才显示 DeepSeek Flash。运行信息只在 `⌘I` / `Ctrl+I` 后出现。

## 启动

需要 aura nightly（`aura --version` 显示 `aura nightly (...)`）。

```sh
git clone https://github.com/cybrid-systems/aura-prism && cd aura-prism
aura test
aura run --grant network            # http://127.0.0.1:8787
DEEPSEEK_API_KEY=... aura run --grant network   # 可选：逐段构图走 DeepSeek Flash
scripts/verify.sh                   # 单元测试 + 启动 + 接口 + 真实 Chromium
```

前端是零构建单页（原生 HTML/CSS/JS + SVG），`web/` 按文件大小缓存正文；改完刷新即可，**同尺寸改动需重启服务**。后端改动需重启。

## 构图管线

`prism/focus.aura` 是唯一核心场景的增量管线：

1. **每段最多 1 条主结论 + 1 条支撑**：主结论必须是一句完整人话结论，支撑只在真正推动理解时出现。节点带 `(src 段落 "完整原文句")`，前端标出 `primary`。
2. **顶部核心主旨持续演进**：每次推进都返回最新的 `core_title` 与（若原文提出）`core_question`，历史回放时连核心主旨一起回放。
3. **主链只连相邻段**：主链关系从上一段主结论指向本段主结论，用自然中文标签（「因此推出」「但转折在于」「换成类比」「举例说明」「前提是」「接着推进」）；支撑节点只用一条短连线挂回本段主结论。没有跨段交叉线。
4. **离线不冒充理解**：没有 Key 时，离线抽取器只从原文挑选完整句子（优先结论/转折/类比/例证），去掉句首连接词后原样保留句意，绝不删词、截断或机械拼关系。界面同时轻提示离线基础模式。
5. **在线只做高质量叙事**：有 `DEEPSEEK_API_KEY` 时，DeepSeek Flash Prompt 以「遮住原文只看图也能 10 秒复述」为目标，要求 10–22 字完整主谓宾结论、明确挂载点与核心主旨；输出仍要过逐字原文锚点校验，不合格就回落离线完整句。
6. 每次只处理刚贴入的一段：客户端带上上一段主结论、核心主旨问题与已读摘要，服务端返回本段新增节点、关系与一句「本段推进」。服务端无会话堆积，长文也不会越贴越慢。
7. **PDF 只在浏览器解析**：复用 `web/vendor/pdfjs/`，PDF 文件不上传；按页提取、按句子/小标题切段，过滤页眉页脚与页码。扫描件给出「没有可提取的文字」的人话提示。
8. **预取只领先一段**：每读一段，前端把下一段的增量构图请求提前发出；服务端以「会话 + 窗口版本 + 段号 + 上一段主结论 + 原文」为键缓存不可变结果。翻段时直接合并缓存；跳章/跳页把窗口版本 +1，旧窗口结果被丢弃。预取缓存最多 48 条，`PRISM_PREFETCH_FIBERS` 控制预取窗口上限。当前 nightly 的空闲 fiber/channel 池会空转，因此预取走 Aura webhook 请求级并发，不额外常驻 worker。
9. **阅读辅助是纯数据变换**：「只看主干」只筛 `primary` 节点；章节折叠只改显示层，展开后节点/关系/锚点与折叠前一致；「若此前提不成立」复用 `reason:propagate`，输出受影响的 `collapsed` / `weakened` 节点与因为链路。
10. 请求体始终远小于 1 MiB：每次只发送当前段、页码/章节、上一段主结论与压缩摘要；PDF 文件不进入请求体。
11. **小白解析（`prism/eli5.aura`）**：`/api/eli5` 接收术语/段落、原文、已读图谱摘要、depth、variant 与 Reader Lens。在线走 DeepSeek 专用 Prompt；离线只抽取原文释义，找不定义就诚实说「原文没有直接解释」，类比留空。所有原文依据必须逐字命中段落，命中不到就隐藏依据并提示。
12. **预热与透镜**：构图完成后最多预热 1–2 个高价值术语的 depth=1 解析（离线模式直接跳过）；结果进服务端有界缓存，点开零等待。Reader Lens 是本地 S-expr，反馈按固定规则更新类比领域权重/known-terms/深度，随 `/api/eli5` 与逐段构图请求带上，只影响解释方式，不改变原文依据。
13. **刷新恢复**：阅读会话（段落流、逐段 states、当前段、章节折叠态、图谱）写入 localStorage；PDF 原文件写入 IndexedDB。刷新后先恢复本地状态，不重建图、不重跑 LLM；小白解析走已有本地缓存并恢复小标记。容量不足时清理当前会话并安静降级，不阻塞阅读。

> 旧版论文精读、双文对照、工作区、导出、图上追问等模块仍保留在后端兼容路由中，但已不在主界面暴露。

## API

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/focus/example` | 内置 8 段原创中文长随笔 |
| POST | `/api/focus/new` | `{title?, mode?}` → 空白理解状态 |
| POST | `/api/focus/step` | `{text, n, session?, window?, page?, chapter?, mode?, prev_main_id?, prev_main_title?, clusters?, summary?}` → 本段新增节点/关系、`core_title` / `core_question`、`primary` 标记与「本段推进」 |
| POST | `/api/focus/prefetch` | `{session, window, mode?, items:[{text,n,prev_main_id?,prev_main_title?,summary?}]}` → 提前计算下一段增量并写入有界缓存 |
| POST | `/api/focus/propagate` | `{nodes, relations, disabled:[id]}` → 确定性反事实传播（不调用 LLM） |
| POST | `/api/eli5` | `{session, kind, text, paragraph_id, paragraph, context, depth, variant, lens}` → 大白话/类比/本文作用/原文依据 |
| POST | `/api/eli5/preheat` | `{session, paragraph_id, paragraph, context, lens, mode}` → 预热 1–2 个高价值概念；离线直接跳过 |
| GET | `/api/health` | 服务状态与当前 LLM 模型 |

错误统一为：

```json
{"ok":false,"error":{"code":"E_BAD_JSON","message":"…中文…","hint":"…下一步…"}}
```

## 验证

```sh
aura test             # 含 tests/focus_test.aura：8 段、稳定 ID、短句长度、单步合并
scripts/verify.sh     # 全链路；有 Playwright 时跑真实浏览器并落盘 e2e/screenshots/
```

`scripts/verify.sh` 会跑两套真实 Chromium 回归：

- 8 段手贴：首屏两栏、每段 1–2 个节点、完整句、主链自上而下、连线数 = 节点数 − 1、核心主旨演进、历史回放、点图回原文、撤回/清空、窄屏无溢出。
- 30 页合成中文 PDF：首屏 < 2 秒、`p.N` 页码、章节行、Space 推进 15 段、早期章节折叠、母节点展开/重折、章节跳页丢旧预取、扫描件提示、节点零重叠、请求体 < 1 MiB、只看主干不触发 LLM、前提反事实高亮。
- 小白解析：悬停/划词/点节点三种触发、四层卡片、depth 1–3、原文依据逐字命中与回跳高亮、缓存不重复请求、已懂标记、Reader Lens 演进/编辑/重置、离线不请求预热。
- 30 页闭环：PDF 首屏、15 段、E 当前段解析（卡片带 `p.N`）、三种触发、刷新后恢复页码/段落/图/折叠态/解析标记/PDF 句柄、缓存秒开且 0 新 LLM 请求、输入框聚焦 E 不误触、Esc/⌘I。

## 视觉自检

真实 Chromium、1440×1000、逐段手动贴入 8 段原创长随笔。下面是**遮住左栏、只看右侧阅读图**的第 1 / 4 / 8 段：

<table>
<tr>
<td><img src="docs/screenshots/issue27-round1-right.png" width="300" alt="第 1 段阅读主线"></td>
<td><img src="docs/screenshots/issue27-round4-right.png" width="300" alt="第 4 段阅读主线"></td>
<td><img src="docs/screenshots/issue27-round8-right.png" width="300" alt="第 8 段阅读主线"></td>
</tr>
<tr><td>第 1 段：核心主旨 + 1 条主结论 + 1 条支撑</td><td>第 4 段：四段推进、单一主线</td><td>第 8 段：完整收束，仍是一条主线</td></tr>
</table>

30 页合成中文技术 PDF 的第 15 段（遮住左栏只看右图）：

<table>
<tr>
<td><img src="docs/screenshots/issue23-first.png" width="300" alt="PDF 首屏"></td>
<td><img src="docs/screenshots/issue23-round15-right.png" width="300" alt="PDF 第 15 段"></td>
<td><img src="docs/screenshots/issue23-propagate.png" width="300" alt="若此前提不成立"></td>
</tr>
<tr><td>拖入后约 0.5 秒读到第 1 段</td><td>15 段 / 3 章，早期两章折叠</td><td>确定性反事实高亮，无 LLM</td></tr>
</table>

小白解析（悬停段落 / 划词 / 点节点）：

<table>
<tr>
<td><img src="docs/screenshots/issue24-card.png" width="420" alt="小白解析卡片"></td>
<td><img src="docs/screenshots/issue24-lens.png" width="420" alt="Reader Lens"></td>
</tr>
<tr><td>四层卡片：大白话 / 通俗类比 / 本文作用 / 可回跳依据</td><td>⌘I 中可查看、编辑、重置的本地 S-expr 透镜</td></tr>
</table>

30 页合成 PDF 闭环与刷新恢复：

<table>
<tr>
<td><img src="docs/screenshots/issue25-first.png" width="300" alt="PDF 首屏"></td>
<td><img src="docs/screenshots/issue25-round15.png" width="300" alt="推进 15 段"></td>
<td><img src="docs/screenshots/issue25-restored.png" width="300" alt="刷新恢复"></td>
</tr>
<tr><td>拖入后约 0.5 秒开始读</td><td>15 段 / 3 章 / 早期章节折叠</td><td>刷新后回到同一段与同一张图</td></tr>
</table>

修复前（#22）同一份 8 段随笔：节点被硬截成半截词组、按主题簇散开、跨簇连线交叉，读者看不出从哪里开始。

<table>
<tr>
<td><img src="docs/screenshots/issue22-round8.png" width="420" alt="修复前第 8 段"></td>
<td><img src="docs/screenshots/issue27-round8-right.png" width="420" alt="修复后第 8 段"></td>
</tr>
<tr><td>修复前：碎词 + 多簇 + 乱线</td><td>修复后：核心主旨 + 完整句 + 单主线</td></tr>
</table>

## 结构

```
main.aura              服务入口
prism/focus.aura       阅读主线、完整句提炼、核心主旨演进、单步构图
prism/server.aura      focus API + 旧版兼容路由
web/index.html         单页入口
web/app.css            暖白两栏、极简排版
web/app.js             文章流、阅读主线布局/缩放/高亮、历史回放、调试抽屉
tests/focus_test.aura  核心场景回归
e2e/smoke.mjs          真实 Chromium 8 段手贴回归
e2e/pdf.mjs            30 页 PDF 流式/预取/折叠/反事实验收
e2e/eli5.mjs           小白解析三种触发/缓存/透镜验收
e2e/final.mjs          30 页闭环 + 刷新恢复 + 快捷键验收
prism/eli5.aura        小白解析、离线回退、预热与有界缓存
e2e/make-pdf.mjs       生成 30 页合成中文技术 PDF
e2e/fixtures/          合成 long-tech.pdf 与 blank.pdf
```

## License

Apache-2.0
