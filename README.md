# Aura-Prism · 逐段读懂一篇文章

**把一篇长随笔一段段贴进去，右侧长出一张真正帮你读懂整篇的理解图。**

主界面只做一件事：左边是你的文章流，右边是逐步生长的理解图。没有模式切换、上传向导、导出菜单或工程徽标。

## 核心场景

- **左栏：文章流**：已贴入的段落按 `#1`、`#2`… 排列；底部一个安静输入框，粘贴一段，按 `⌘↵` / `Ctrl+Enter` 或点「加入理解」。
- **右栏：一张图**：每段只长 1–3 个节点；旧节点位置稳定，本段新增柔和点亮；6–8 段后按主题簇分列、分层防重叠。底部单行给出「本段推进」。
- **点图看原文**：点节点，左侧滚动并高亮对应段落，节点旁浮出原文依据。
- **点段看演化**：点左侧任意 `#k`，右侧切回读到第 `k` 段时的图；`↑/↓` 也能前后回放。
- **最小操作**：撤回上一段、清空重开、一键试用 8 段原创长随笔。
- **零工程痕迹**：运行信息只在 `⌘I` / `Ctrl+I` 后出现。

## 启动

需要 aura nightly（`aura --version` 显示 `aura nightly (...)`）。

```sh
git clone https://github.com/cybrid-systems/aura-prism && cd aura-prism
aura test
aura run --grant network            # http://127.0.0.1:8787
DEEPSEEK_API_KEY=... aura run --grant network   # 可选：逐段构图走 DeepSeek Flash
scripts/verify.sh                   # 单元测试 + 启动 + 接口 + 真实 Chromium
```

前端是零构建单页（原生 HTML/CSS/JS + SVG），`web/` 每次请求都从磁盘读取，改完刷新即可。后端改动需重启。

## 构图管线

`prism/focus.aura` 是唯一核心场景的增量管线：

1. 每段提炼 **1–3 个 6–18 字短句节点**，禁止整句摘抄；每条节点都带 `(src 段落 "原文片段")`。
2. 关系使用自然中文标签：`类比`、`区别于`、`因为`、`推出`、`举例`、`转折`、`深化`、`补充`。
3. 节点 ID 以 `pN-` 开头（`p3-a`、`p3-b`），旧段 ID 永不改写；前端按簇内追加顺序分配固定槽位，旧节点不跳。
4. 6–8 段后按主题簇分列；同一簇内主干关系走右侧留白，跨簇关系走簇间空隙，避免连线穿过节点。
5. 每次只处理刚贴入的一段：客户端带上上一段的主线信息与主题簇，服务端返回本段新增节点、关系与一句「本段推进」。因此服务端无会话堆积，长文也不会越贴越慢。
6. 有 `DEEPSEEK_API_KEY` 时使用专门的逐段构图 Prompt；失败或没有 Key 时使用确定性离线提炼器，开箱即用。原文锚点用逐字子串校验，伪造引文会被丢弃或回退。

> 旧版论文精读、双文对照、工作区、导出、图上追问等模块仍保留在后端兼容路由中，但已不在主界面暴露。

## API

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/focus/example` | 内置 8 段原创中文长随笔 |
| POST | `/api/focus/new` | `{title?, mode?}` → 空白理解状态 |
| POST | `/api/focus/step` | `{text, n, mode?, drafts?, prev_main_id?, prev_main_title?, clusters?, summary?}` → 本段新增节点/关系、主题簇与「本段推进」 |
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

浏览器回归会逐段贴入 8 段，断言：首屏只有两栏、节点 6–18 字、节点无重叠、点图回原文、点历史段回放、撤回/清空、窄屏无横向溢出，并保存第 1 / 4 / 8 段截图。

## 视觉自检

真实 Chromium、1440×1000、逐段手动贴入 8 段原创长随笔后的第 1 / 4 / 8 段：

<table>
<tr>
<td><img src="docs/screenshots/issue22-round1.png" width="300" alt="第 1 段理解图"></td>
<td><img src="docs/screenshots/issue22-round4.png" width="300" alt="第 4 段理解图"></td>
<td><img src="docs/screenshots/issue22-round8.png" width="300" alt="第 8 段理解图"></td>
</tr>
<tr><td>第 1 段：4 个起手节点</td><td>第 4 段：两个主题簇</td><td>第 8 段：三簇分层、无重叠</td></tr>
</table>

## 结构

```
main.aura              服务入口
prism/focus.aura       逐段提炼、自然关系、主题簇、单步构图
prism/server.aura      focus API + 旧版兼容路由
web/index.html         单页入口
web/app.css            暖白两栏、极简排版
web/app.js             文章流、理解图布局/缩放/高亮、历史回放、调试抽屉
tests/focus_test.aura  核心场景回归
e2e/smoke.mjs          真实 Chromium 逐段贴入与视觉断言
```

## License

Apache-2.0
