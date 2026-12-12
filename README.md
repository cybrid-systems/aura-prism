# Aura-Prism

**把文章与书籍编译成可验证、可交互的 Aura EDSL 可视化知识程序。**

读长文低效，是因为作者脑子里的结构被压成了一条线。Aura-Prism 把线性文本编译成一段 `(doc ...)` 纯数据 S-expression：概念、论点、证据、关系、可拨弄的机制。每个节点都带原文锚点，先过门禁再渲染成多视图阅读器。

- **防幻觉门禁**：每个 `(src 段落 "原文片段")` 都回到原文逐字核对；白名单原语、ID 唯一、关系无悬空引用、规则表达式白名单。EDSL 永不 `eval`。
- **假设推演**：撤回任一前提或证据，沿 `depends / supports / causes` 计算哪些结论失去依据、哪些被削弱（纯函数、确定性）。
- **语义 Diff**：两篇文章的共同概念、一致主张、冲突主张、各自独有的论点与前提。
- **双模式编译**：有 `DEEPSEEK_API_KEY` 走 DeepSeek（默认 `deepseek-flash`），门禁失败带错误回喂重试一次，仍失败回落离线；没有 Key 用确定性离线抽取器，开箱即用。

## 启动

需要 aura nightly 渠道（[安装 nightly](https://github.com/cybrid-systems/aura/blob/main/docs/install.md)；本地已安装 nightly 时 `aura --version` 会显示 `aura nightly (<sha>)`）。

```sh
git clone https://github.com/cybrid-systems/aura-prism && cd aura-prism
aura test                      # 全部单元测试：解析 / 门禁 / 传播 / 编译 / 上传 / 论文 / 伴读 / 对话 / 布局 / 追问 / 工作区
aura run --grant network       # http://127.0.0.1:8787
PORT=9000 HOST=0.0.0.0 aura run --grant network
DEEPSEEK_API_KEY=... aura run --grant network   # Live LLM 编译；PRISM_LLM_MODEL 可换模型
scripts/verify.sh              # 测试 + 启动 + 接口/页面冒烟 +（可用时）浏览器冒烟
```

启动后终端会打印访问地址、编译模式、场景样例、快捷键与验证命令，不打印任何 Key。端口被占用时会提示换端口，例如 `PORT=8788 aura run --grant network`。

**前端热加载**：`/`、`/index.html`、`/app.css`、`/app.js` 每次请求都从 `web/` 读取（`Cache-Control: no-store`），改完刷新浏览器即可，无需重启。静态路由是硬编码白名单，不能读取 `web/` 之外的文件。`/api/dev/version` 返回页面资源的摘要；本机开发时前端会轮询它，发现资源变化自动刷新。Aura 后端改动仍需重启。

**浏览器 E2E**：`./scripts/e2e.sh` 会自动安装 `e2e/` 依赖、起一个临时服务并在真实 Chromium 里跑完整回归（首屏、论文、机制沙盒、时间线、逐段伴读、对话、PDF、工作区、窄屏）；`scripts/verify.sh` 在依赖已安装时会自动带上这一步。

**错误契约**：所有 `/api/*` 错误返回
`{"ok":false,"error":{"code":"E_BAD_JSON","message":"…中文…","hint":"…下一步…"}}`。
常见机器码：`E_BAD_JSON`、`E_EMPTY`、`E_TOO_LARGE`、`E_UNSUPPORTED`、`E_NOT_FOUND`、`E_GATE_FAILED`、`E_LLM_FAILED`。非法 JSON 返回结构化 400，不是 500；成功响应沿用原有字段。

项目骨架由 `aura new package aura-prism` 生成。`aura-` 前缀保留给官方索引包，所以 nightly 下以应用形态运行（见 `aura.toml` 的 `aura = "nightly"`）。

## 阅读器

`web/index.html` + `web/app.css` + `web/app.js` 是零构建单页（原生 HTML/CSS/JS + SVG），由 Aura 服务直接提供。

- **首屏只有入口**：拖放区、「选择文件 / 粘贴文字」与三张场景卡片（论文精读 / 长文逐段伴读 / 双文观点对照）。
- **阅读态左原文右解释**：原文约占 58%，行宽控制在舒适阅读区间；右侧只显示当前场景最匹配的一种解释，其他视图收进画布右上角的轻切换菜单。
- **三档粒度**：概览 / 标准 / 细节，用画布上的小分段控件或 `-` / `=` 切换。
- **开发者抽屉**：`⌘I` / `Ctrl+I` 打开，默认隐藏。源码、原文核对、编译模式与耗时、最近请求和最小 `curl` 复现命令都在这里。
- **键盘优先**：`j` / `↓` / `Space` 下一段，`k` / `↑` 上一段，`⌘K` 命令面板，`?` 快捷键帮助，`Esc` 关闭浮层。
- **状态在 URL**：`#/read/<doc>?scene=paper&view=paper&p=3`，刷新与分享不丢位置。
- 点任意解释内容，左侧原文滚动并高亮对应句子；假设撤回推演仍在论证图中。

上传入口支持 Markdown / TXT / HTML / PDF：HTML 在服务端剥离标签并解码常见实体；PDF 的文字层在浏览器端用随仓库提供的 PDF.js 抽取（`web/vendor/pdfjs/`），按页带页码上传，服务端不会接收二进制。长文档超过 12000 字时按段落分块编译、合并后对完整原文重跑门禁。

**论文精读模式**：识别出论文后，右栏依次显示一页纸（核心命题 + 最多 3 条贡献）、方法流程、实验结果与消融表、假设与作者自述局限。表格只收录能在原文对应段落逐字找到的数字；每条内容都带页码徽章，点击回到原文。点开方法步骤会展开一句话说明；对假设点「若此假设不成立」复用确定性传播，标出受影响的结论。

**长文逐段伴读**：打开长文或 PDF 后按段推进；每段只编译当前段并合并进会话，右侧只新增 1–3 个核心内容，附一行「本段一句话 + 与上文关系」。`j` / `↓` / `Space` 下一段，`k` / `↑` 上一段；已读段可点击回看当时的画布快照，`Esc` / 「回到当前进度」返回。当前段还没准备好时，左侧原文照常阅读，右侧显示骨架占位。

**对话式分段输入**：从首屏「从一段对话开始」或命令面板新建对话。左侧像对话框一样一段段输入，右侧每轮只高亮新增、变更与冲突内容，并给出一句结构变化解释；已有节点 ID 不变，补充内容用 `supports`、反驳/修正用 `refutes`/`contrasts`。可点击任意一轮回看当时布局，或「撤回上一轮」恢复。

**图上追问**：点击节点/连线打开追问面板。回答强制分为「原文可验证依据」与「模型外推说明」：每条依据都回查节点 src 与对应段落，伪造引文/不存在节点会被回答门禁降级；「撤回推演」复用确定性传播并展示原因链，「隐含前提」「自定义追问」在无 Key 时说明需要 Live。

**工作区与导出**：文档/对话快照保存为本地 `.prism-workspace/docs/<id>.json`（先写临时文件再替换），刷新或重启后可恢复；可导出 Markdown 摘要、独立 HTML 卡片与当前结构 SVG。两文对照支持内容对照和版本差异，版本模式额外列出新增/删除/变更节点与新关系，冲突关系单独标红。

**内容自适应布局**：文档可声明 `(layout ...)` / `(order ...)` / `(structure ...)`；否则服务端按对照关系占比、`model`、时间线索、概念/主张比例推荐主视图，并在画布顶部说明依据。时间线按声明顺序或原文顺序排列；层级树按 `structure` 或支撑/依赖关系展开。论证图提供缩放、适应窗口与可点击缩略导航。

内置 5 篇原创示例：分布式缓存一致性（技术）、深度阅读与碎片信息（随笔）、先做单体 vs 第一天就拆服务（对照 diff），以及一篇带模拟页码的中文技术论文（论文精读）。

## EDSL

```lisp
(doc cache-consistency
  (title "分布式缓存的一致性权衡")
  (concept ttl "TTL 过期" "旧值留在缓存里的最长时间上限" (src p4 "直到 TTL 过期才被纠正"))
  (claim fast-fill "前提：回填耗时远小于写库耗时" assumption
         (src p5 "读请求回填缓存的耗时，通常远小于写请求更新数据库的耗时"))
  (claim ca-default "Cache-Aside 足以作为默认选择" conclusion (src p3 "因此成为大多数系统的默认选择"))
  (evidence bench "开启 500ms 双删后陈旧读降到 0.05% 以下" (src p6 "开启 500 毫秒的延迟双删后降到 0.05% 以下"))
  (relation ca-default fast-fill depends "默认安全的前提是回填足够快")
  (model stale "陈旧读窗口估算"
    (param ttl 60 1 600 "秒")
    (param dd 1 0 1 "延迟双删 0=关 1=开")
    (rule "最坏情况下旧值存活（秒）" (* ttl (- 1 (* dd 0.99))))))
```

| 原语 | 形状 |
|---|---|
| concept | `(concept id "名" "摘要" (src pN "原文"))` |
| claim | `(claim id "主张" thesis\|assumption\|conclusion (src pN "原文"))` |
| evidence | `(evidence id "摘要" (src pN "原文"))` |
| method | `(method id "步骤" "一句话说明" (src pN "原文"))`：论文方法流程 |
| result | `(result id "方法" "数据集" "指标" "数值" (src pN "原文"))`：数值必须逐字出现在引文里 |
| limitation | `(limitation id "局限" (src pN "原文"))` |
| role | `(role 节点id problem\|contribution\|method-step\|result\|limitation\|assumption)`：可选论文角色 |
| layout | `(layout argument\|timeline\|matrix\|tree\|flow)`：推荐主视图 |
| order | `(order 节点id 序号 "时间标记")`：时间线排序 |
| structure | `(structure 节点id root\|branch\|leaf)`：层级树标注 |
| relation | `(relation from to supports\|depends\|causes\|contrasts\|refutes "说明")`，`A depends B` 表示 A 依赖 B |
| model | `(model id "名" (param 名 默认 最小 最大 "单位") ... (rule "说明" 表达式))`，表达式只允许 `+ - * / min max pow abs sqrt log exp clamp` 和参数名 |

段落号 `pN` 按空行切分原文得到，`#` 标题行单独成段。

## API

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | 服务状态、样例数、当前 LLM 模型（无 Key 时为 null） |
| GET | `/api/samples` | 样例列表与门禁通过率 |
| GET | `/api/doc/:id` | 样例的 EDSL 源码、规范化文档、段落、门禁报告（也支持 `/api/doc?id=`） |
| GET | `/api/dev/version` | 页面资源摘要，用于开发时自动刷新 |
| POST | `/api/compile` | `{text, title?, mode: auto\|offline\|llm}` → EDSL + 门禁 + 文档 |
| POST | `/api/upload` | `{filename, format: md\|txt\|html\|pdf-text, content?, pages?, title?, mode?}` → 编译结果 + `source` + `outline` + 带 `page` / `section` 的段落 |
| POST | `/api/paper` | `{doc}` → 论文结构（核心命题、贡献、方法、结果、假设、局限） |
| — | `/api/doc`、`/api/compile`、`/api/upload` | 响应附带 `recommended_view` 与 `recommend_reason`（新增字段，旧前端可忽略） |
| POST | `/api/read/open` | `{text, pages?, title?, mode?}` → 会话 ID、段落、第 1 段解释 |
| POST | `/api/read/step` | `{session, para, mode?}` → 当前段增量、解释、关系标签与累计画布快照 |
| POST | `/api/read/snapshot` | `{session, para}` → 回看读到该段时的快照 |
| POST | `/api/session` | `{title?, mode?}` → 新建对话会话 |
| POST | `/api/session/get` | `{id}` → 当前累计原文、EDSL、布局与轮次摘要 |
| POST | `/api/session/append` | `{id, text, mode?}` → 本轮增量 diff、解释、累计布局 |
| POST | `/api/session/undo` | `{id}` → 撤回上一轮并恢复布局 |
| POST | `/api/session/list` | `{}` → 内存会话列表 |
| POST | `/api/explain` | `{doc, target, question: evidence\|withdraw\|premises\|free, text?, disabled?}` → grounded / inferred / propagation |
| POST | `/api/propagate` | `{doc, disabled: [id...]}` → 受影响节点（collapsed / weakened） |
| POST | `/api/diff` | `{a, b, kind?}`；`kind=version` 额外返回新增/删除/变更节点 |
| POST | `/api/workspace/save` | `{kind, id, snapshot}` → 本地 JSON 快照 |
| POST | `/api/workspace/get` | `{kind, id}` → 快照 |
| POST | `/api/workspace/list` | `{kind}` → 快照列表 |
| POST | `/api/workspace/delete` | `{kind, id}` → 删除 |
| POST | `/api/export` | `{doc, format: markdown\|html\|svg}` → `{filename, mime, content}` |
| POST | `/api/gate` | `{edsl, text}` → 门禁报告 |
| POST | `/api/model` | `{doc, model, values}` → 规则计算结果 |

`doc` / `a` / `b` 是样例 ID，或 `{"edsl": "...", "text": "..."}`（编译产物由前端回传，服务端无状态）。

## 结构

```
main.aura              服务入口（PORT 默认 8787）
prism/sexp.aura        纯数据 S-expression 读写器
prism/text.aura        段落 / 句子切分、相似度
prism/gate.aura        溯源门禁 + 规则白名单解释器
prism/reason.aura      假设传播 + 语义 diff
prism/extract.aura     离线结构抽取器
prism/ingest.aura      HTML 剥离、PDF 分页文本、小节与页码元数据
prism/chunk.aura       长文档分块编译、节点前缀与跨块概念合并
prism/paper.aura       论文结构识别、角色归类、结果数字核对
prism/layout.aura      内容自适应布局推荐（对照/时间线/层级/机制）
prism/explain.aura     图上追问、回答门禁、原文依据与模型外推分离
prism/read.aura        逐段伴读会话、增量编译、稳定 ID 与历史快照
prism/session.aura     对话式分段输入：轮次状态、语义合并、撤回
prism/store.aura       本地工作区 JSON 快照（原子写入 / 列表 / 删除）
prism/export.aura      Markdown / HTML / SVG 导出
prism/compile.aura     双模式编译（DeepSeek / 离线）
prism/library.aura     内置样例
prism/server.aura      std/webhook 路由
samples/               原创示例文章 (.md) + 预编译 EDSL (.aura)
web/index.html         单页阅读器入口
web/app.css            阅读器样式（浅色/深色跟随系统）
web/app.js             阅读器状态机与视图
web/vendor/pdfjs/      PDF.js legacy 构建（浏览器端抽取文字层，含 Apache-2.0 LICENSE）
scripts/verify.sh      一条命令完成测试、启动、接口冒烟与浏览器冒烟
scripts/e2e.sh         真实 Chromium E2E（自动装 e2e 依赖并起临时服务）
e2e/                   Playwright 回归、固定 PDF fixture 与截图（node_modules/screenshots 已忽略）
scripts/e2e.sh         真实 Chromium E2E（自动装 e2e 依赖并起临时服务）
e2e/                   Playwright 回归、固定 PDF fixture 与截图（node_modules/screenshots 已忽略）
tests/                 aura test 用例与 golden
```

## License

Apache-2.0
