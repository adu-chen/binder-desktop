# Binder 前端冷启动与内存基线（2026-12-05）

> 对应报告附录 B / §5.5 空白项 1：前端冷启动与内存基准脚本。
> 脚本：`scripts/bench_cold_start.mjs`（零新增 npm 依赖，原生 Node WebSocket/HTTP CDP）。
> 口径：`dist/` 构建产物分析 + `vite preview` + 本机 headless Google Chrome 连续 3 次冷启动。
> 边界：未修改 `src/`、`cloud/`、`vite.config.ts`、`package.json` 或任何生产代码。

## 0. 结论摘要

| 指标 | 结果 |
|---|---|
| 首屏同步引用（JS+CSS，11 个文件） | **5,688.77 kB** / gzip **1,765.51 kB** |
| 业务入口 chunk | 2,800.24 kB / gzip 852.97 kB（占首屏 49.22%） |
| vendor 分包 | 2,568.54 kB / gzip 860.35 kB（占首屏 45.15%） |
| 异步懒加载 JS | 60 个 chunk / 7,176.66 kB / gzip 2,089.93 kB（占全部 JS 57.34%） |
| 与分包前基线（5,174.96 / 1,717.43 kB） | 首屏 **+513.81 kB（+9.93%）**，gzip **+48.08 kB（+2.80%）**；入口 chunk **-2,374.72 kB（-45.89%）** |
| DOMContentLoaded 中位 | **578.3 ms** |
| Load 中位 | **578.4 ms**（宿主墙钟中位 584.22 ms） |
| FCP | 仅 1/3 次取得，**812 ms**（其余两次无 paint entry，不可当作稳定中位） |
| JS Heap（GC 后） | used **10.33 MiB**，total **11.17 MiB** |
| Console Error | 2 条/次（Tauri IPC 缺失，纯浏览器环境的预期差异） |
| 失败请求 | 1 个/次（`/favicon.ico` 404） |
| 清理 | preview 端口已关闭；Chrome profile 全部删除；dist 在测量期间未变 |

**分包结论**：本次分包**没有降低首屏总字节**（相对记录基线反而 +9.93%），它的收益是
**缓存粒度**——业务代码变更时只需重新下载 2.80 MB 入口 chunk，2.57 MB vendor 仍可命中
缓存；未分包时整块 5.17 MB 都会失效。首屏总字节上升同时包含测量之后的代码增量，
不能全部归因于分包本身（详见 §3）。

**测量限制（重要）**：纯 Chrome 没有 Tauri 运行时，应用在首个 IPC 调用处失败，
`#root` 子节点为 0、body 文本为 0；因此 DCL/Load/FCP/Heap 反映的是“外壳资源加载 +
启动失败”的真实冷启动，而不是桌面 WebView 中完整工作台的冷启动/首屏可用内存。
桌面 WebView 实测仍是未验证项（见 §6）。

## 1. 方法与环境

### 1.1 脚本流程

1. **构建新鲜度**：比较 `dist/index.html` 与 `src/**`、`public/**`、`index.html`、
   `vite.config.ts`、`package.json`、`tsconfig.json` 的最新 mtime；过期则 `npm run build`。
2. **产物分析**：解析 `dist/index.html` 的 `<script src>`、`<link rel=modulepreload>`、
   `<link rel=stylesheet>`，按实际文件 `stat` 计算原始体积与 gzip(level 9) 体积；区分
   entry / vendor / CSS / 异步 chunk。
3. **preview**：`npx --no-install vite preview --port 14200 --strictPort --host 127.0.0.1`，
   轮询到 200 后开始测量。
4. **冷启动**：每次启动全新 headless Chrome（新 `--user-data-dir`、`Network.setCacheDisabled`、
   新 renderer 进程），经原生 CDP 采集 `DOMContentLoaded`、`Load`、FCP、`performance.memory`、
   `Runtime.getHeapUsage`（强制 GC 后）、console error、失败请求；每轮结束 `Browser.close`，
   SIGTERM/SIGKILL 进程组兜底，删除 profile。
5. **清理**：`finally` 中关闭 preview、验证端口关闭、删除临时 profile；`SIGINT/SIGTERM`
   同样走清理。

### 1.2 环境

| 项 | 值 |
|---|---|
| 机器 | Apple M1，8.0 GiB，macOS 27.2.0 arm64 |
| Node | v23.11.0（内置 WebSocket） |
| 浏览器 | Google Chrome 158.0.8127.108（`/Applications/Google Chrome.app/...`） |
| 预览 | Vite 5.4.21 `vite preview`，`http://127.0.0.1:14200/` |
| 参数 | `--runs=3`（默认 3），端口 14200 |
| 时间 | 2026-12-05 06:43–06:44（America/Mexico_City） |

> 本会话运行在受限沙箱内，Chrome 自带 renderer sandbox 初始化失败会导致 target crash；
> 因此基准浏览器使用 `--no-sandbox`（仅本地只读基准页）。该参数不进入产品运行时。

### 1.3 构建稳定性

- 最终交付运行开始时 `src/components/prv/pptxP0.test.ts` 比旧 `dist` 新 27.6s，脚本执行了
  `npm run build`，**exit 0**，耗时 **1m 15s**，构建 2,728 modules；
- 构建后 `dist/index.html` mtime = 2026-12-05 06:43:38；
- 测量结束后再次比对 index.html + 入口 chunk 的 mtime/size：`distStableDuringRun = true`；
- 说明：工作区同时存在其他会话的未提交改动（PPTX 等），本次未触碰、未回退任何文件。
  在更早的一次构建尝试中，这些**范围外**文件曾出现临时 TS 错误（`PptxEditor.tsx`）；
  脚本按“不修改生产代码”的边界未做修复，随后外部改动恢复可构建，最终构建成功。
  脚本因此保留“构建失败但旧 dist 完整时，明确标注陈旧产物口径继续”的降级分支，
  本次交付未触发该分支。

## 2. 构建产物分析

### 2.1 首屏同步引用

`index.html` 2.04 kB（内联主题脚本 0.81 kB），同步脚本 1 个 + modulepreload 8 个 + 样式 2 个：

| 角色 | 类型 | 原始 kB | gzip kB | 占首屏 | 文件 |
|---|---|---:|---:|---:|---|
| entry | js | 2,800.24 | 852.97 | 49.22% | `index-Bp9mnzPn.js` |
| vendor | js | 844.41 | 314.26 | 14.84% | `vendor-docxml-BGgt328X.js` |
| vendor | js | 542.86 | 168.61 | 9.54% | `vendor-editor-iwmIexN7.js` |
| vendor | js | 496.41 | 170.41 | 8.73% | `vendor-codemirror-Dvn-Wgma.js` |
| css | css | 319.98 | 52.20 | 5.62% | `index-DoqWrILm.css` |
| vendor | js | 261.07 | 76.67 | 4.59% | `vendor-katex-BL6WNkCZ.js` |
| vendor | js | 214.50 | 68.26 | 3.77% | `vendor-react-J22QBlAt.js` |
| vendor | js | 162.07 | 49.11 | 2.85% | `vendor-markdown-JsK1INsP.js` |
| vendor | css | 29.29 | 7.94 | 0.51% | `vendor-katex-BYZTj3zW.css` |
| vendor | js | 16.43 | 4.30 | 0.29% | `vendor-tauri-Dtpr5qqV.js` |
| vendor | js | 1.49 | 0.79 | 0.03% | `vendor-editor-shared-Vcq4gwWv.js` |
| **合计** | | **5,688.77** | **1,765.51** | 100% | 11 个文件 |

拆分：

- JS：5,339.50 kB / gzip 1,705.37 kB；CSS：349.27 kB / gzip 60.14 kB；
- 业务入口：2,800.24 kB / gzip 852.97 kB（49.22%）；
- vendor：2,568.54 kB / gzip 860.35 kB（45.15%）；
- 字体（KaTeX woff/woff2/ttf）不在同步引用中，由 CSS 按需加载，未计入首屏 JS/CSS。

### 2.2 异步懒加载

全部 JS 69 个 chunk / 12,516.15 kB；其中 60 个不在首屏同步集合，共 **7,176.66 kB /
gzip 2,089.93 kB，占全部 JS 57.34%**。最大的异步 chunk：

| 原始 kB | gzip kB | 文件 |
|---:|---:|---|
| 1,513.72 | 460.75 | `elk-XV6XMXQE-hn3krzn6.js` |
| 829.71 | 227.72 | `mathlive.min-Cyf9TyA3.js` |
| 684.81 | 166.29 | `mermaid.core-CIwgZ-Kg.js` |
| 657.37 | 138.88 | `cynefin-EF2NZ3EQ-CxBLEQ_C.js` |
| 563.37 | 188.02 | `docxParseWorker-Bh0vgSQa.js` |
| 512.48 | 150.75 | `index-C-n9CmJP.js` |
| 451.14 | 143.51 | `cytoscape.esm-Di_ihNId.js` |
| 261.90 | 77.13 | `katex-Be3d8Y4U.js` |

> 注意：`index-C-n9CmJP.js` 是业务侧动态 import 的 chunk，不是首屏入口；
> 首屏入口是 `index-Bp9mnzPn.js`。

## 3. 与分包前基线的量化对比

基线（报告记录值）：主 chunk **5,174.96 kB / gzip 1,717.43 kB**。

| 项 | 基线 | 本次 | 差量 |
|---|---:|---:|---:|
| 首屏同步总量 | 5,174.96 kB | 5,688.77 kB | **+513.81 kB（+9.93%）** |
| 首屏同步 gzip | 1,717.43 kB | 1,765.51 kB | **+48.08 kB（+2.80%）** |
| 业务入口 chunk | 5,174.96 kB | 2,800.24 kB | **-2,374.72 kB（-45.89%）** |
| 独立可缓存 vendor | 0 | 2,568.54 kB / gzip 860.35 kB | 缓存粒度收益 |

解读：

1. **首屏总字节没有下降**。当前同步总量比记录基线大 513.81 kB（gzip +48.08 kB）。
   由于基线是历史记录、当前工作区又包含基线之后的功能增量，无法把差额全部归因于
   分包；要严格归因需要在同一 commit 上分别构建“分包前/后”两个产物，本次边界内不可行。
2. **分包收益是缓存失效范围**。业务代码变更后，入口 chunk（2.80 MB）需要重新下载，
   8 个 vendor chunk（2.57 MB）文件名带内容哈希、可继续命中缓存；未分包时整块
   5.17 MB 都会失效。按 gzip 计，重复下载从 1,717.43 kB 降到 852.97 kB（-50.34%）。
3. **首屏仍偏重**。5.69 MB / 1.77 MB gzip 的首屏，对 WebView 冷启动仍是主要成本；
   docxml（844 kB）、editor（543 kB）、codemirror（496 kB）、katex（261 kB）都在
   modulepreload 中，即使欢迎页未使用也会参与首屏网络竞争。

## 4. 冷启动与内存实测

每次均为全新 Chrome 进程 + 全新 profile + 禁用 HTTP 缓存，连续 3 次：

| # | DCL ms | Load ms | 宿主墙钟 ms | FCP ms | Heap used/total MiB | DOM 节点 | Console Error | 失败请求 |
|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 | 702.7 | 702.9 | 710.50 | 812 | 10.33 / 11.17 | 20 | 2 | 1 |
| 2 | 578.3 | 578.4 | 584.22 | n/a | 10.33 / 11.17 | 20 | 2 | 1 |
| 3 | 477.9 | 478.0 | 487.34 | n/a | 10.33 / 10.92 | 20 | 2 | 1 |
| **中位** | **578.3** | **578.4** | **584.22** | **812（1/3）** | **10.33 / 11.17** | **20** | **2** | **1** |

补充数据（每轮相同）：

- `resourceCount = 14`，`transferBytes = 1,825,734 B`，`decodedBytes = 5,739,061 B`；
  与 gzip 合计 1,765.51 kB 基本吻合（预览服务器的压缩/协议开销差异）。
- `performance.memory` 采样（GC 前）：used ≈ 16.84 MiB，total ≈ 22.66 MiB；
  上表 Heap 为 `HeapProfiler.collectGarbage` 后的 `Runtime.getHeapUsage`，used 10.33 MiB。
- `rootChildren = 0`，`bodyTextLength = 0`，`readyState = complete`，`title = Binder`。
- V8 性能计数（单次）：`ScriptDuration ≈ 0.177 s`，`TaskDuration ≈ 0.318 s`，
  `Nodes = 80`，`Documents/Frames = 4`。

### 4.1 为什么 FCP 只有 1/3

Headless Chrome 对“只画了背景、没有内容”的页面不保证产生 `first-contentful-paint`
entry；3 次中仅 #1 有 812 ms 的记录。因此：

- 不应把 812 ms 当作 3 次稳定中位；
- DCL/Load 与宿主墙钟是稳定可比的；
- 真正的“首屏可用”指标需要在 Tauri WebView 中测（见 §6）。

## 5. Console Error 与失败请求

每次固定 2 条 console error + 1 个 404：

1. `TypeError: Cannot read properties of undefined (reading 'metadata')`
   来自 `vendor-tauri`（`@tauri-apps/api`），根因是纯 Chrome 没有注入
   `window.__TAURI_INTERNALS__`；
2. `ws.active_workspace failed [?] Cannot read properties of undefined (reading 'invoke')`
   同一根因，应用在启动时调用 Tauri IPC 失败；
3. `GET /favicon.ico` → 404（`dist/` 中没有 favicon；不影响应用资源）。

除 favicon 外，11 个同步 JS/CSS 资源全部 200，无网络失败。上述 2 条 console error
是“纯浏览器基准”的环境差异，不是桌面 WebView 的回归；但也说明当前基准无法覆盖
真实工作台首屏渲染，见 §6。

## 6. 限制与未验证项

1. **不是 Tauri WebView 实测**。纯 Chrome 缺少 IPC，应用未渲染工作台；DCL/Load/FCP
   只覆盖资源加载、解析、执行到首个 IPC 失败。桌面 WebView（WKWebView）中的真实
   首屏可用时间、完整 JS Heap、渲染进程内存仍是未验证项。
2. **Heap 是 GC 后值，不是峰值**。`performance.memory` GC 前 used 约 16.84 MiB；
   峰值/V8 外部内存（ArrayBuffer、图片解码）未纳入。
3. **FCP 采样不足**（1/3），且 headless paint 行为与 WKWebView 不同。
4. **基线不可严格归因**。首屏 +513.81 kB 包含基线之后的代码增量；没有同 commit 的
   分包前后对照产物。
5. **font/媒体资源**未计入首屏体积（由 CSS 按需加载），KaTeX 字体在公式出现时才请求。
6. **本机单次会话**，未做多机器/冷 OS 缓存/弱网对比；`vite preview` 在本机回环，
   网络 RTT 接近 0。

## 7. 原始输出

命令：

```bash
node scripts/bench_cold_start.mjs
```

关键原始输出（完整 stdout 见运行日志；JSON 可在 `--- BENCH_JSON_BEGIN ---` 与
`--- BENCH_JSON_END ---` 之间获取）：

```text
== 1. dist 构建产物分析 ==
index.html 2.04 kB（内联脚本 0.81 kB）；同步脚本 1 个，modulepreload 8 个，样式 2 个

首屏同步合计：11 个文件，原始 5688.77 kB / gzip 1765.51 kB
（JS 5339.5 / 1705.37 kB，CSS 349.27 / 60.14 kB）
其中业务入口 chunk：2800.24 kB / gzip 852.97 kB（占同步 49.22%）；
vendor 分包：2568.54 kB / gzip 860.35 kB（占同步 45.15%）
异步懒加载 JS：60 个 chunk，7176.66 kB / gzip 2089.93 kB，
占全部 JS 57.34%（全部 JS 69 个 / 12516.15 kB）

== 2. 与分包前基线对比 ==
分包前（记录值）：主 chunk 5174.96 kB / gzip 1717.43 kB
当前首屏同步：    5688.77 kB / gzip 1765.51 kB
首屏总差量：      +513.81 kB（+9.93%），gzip +48.08 kB（+2.8%）
业务入口 chunk：  2800.24 kB（相对基线 -2374.72 kB，-45.89%）
缓存收益：改业务代码时仅入口 chunk（2800.24 kB）需要重新下载，
2568.54 kB vendor（gzip 860.35 kB）可继续命中缓存。

[preview] npx --no-install vite preview --port 14200 --strictPort --host 127.0.0.1
[preview] 就绪 1441.94 ms

== 3. 冷启动实测（headless Chrome + 原生 CDP） ==
[run 1/3] ... 
  #1  DCL 702.7 ms  Load 702.9 ms（宿主墙钟 710.50 ms）  FCP 812 ms
      Heap 10.33/11.17 MiB  DOM 20 节点  ConsoleError 2  失败请求 1
[run 2/3] ...
  #2  DCL 578.3 ms  Load 578.4 ms（宿主墙钟 584.22 ms）  FCP n/a
      Heap 10.33/11.17 MiB  DOM 20 节点  ConsoleError 2  失败请求 1
[run 3/3] ...
  #3  DCL 477.9 ms  Load 478.0 ms（宿主墙钟 487.34 ms）  FCP n/a
      Heap 10.33/10.92 MiB  DOM 20 节点  ConsoleError 2  失败请求 1

== 4. 冷启动汇总（中位数） ==
  DOMContentLoaded 578.3 ms；Load 578.4 ms；FCP 812 ms（1/3 次有 paint 记录）；
  宿主墙钟 584.22 ms
  JS Heap used 中位 10.33 MiB（均值 10.33 MiB），total 中位 11.17 MiB；
  DOM 20 节点；#root 子节点 0；body 文本 0 字符
  Console Error 中位 2 条；失败请求中位 1 个；资源传输中位 1825734 B

== 5. 清理 ==
  preview 端口关闭：是；清理耗时 14.12 ms
  临时 Chrome profile：已全部删除
  dist 产物在基准期间保持不变：是；profile 删除：是
```

退出码：**0**。

关键 JSON 片段：

```json
{
  "build": {
    "distIndexMtime": "2026-12-05T12:43:38.235Z",
    "rebuilt": true,
    "buildExitCode": 0,
    "buildFailed": false,
    "usingStaleDist": false,
    "distStableDuringRun": true
  },
  "coldStart": {
    "mode": "headless-cdp",
    "summary": {
      "runs": 3,
      "dclMedianMs": 578.3,
      "loadMedianMs": 578.4,
      "fcpMedianMs": 812,
      "fcpSamples": 1,
      "navigateWallMedianMs": 584.22,
      "heapUsedMedianMb": 10.33,
      "heapTotalMedianMb": 11.17,
      "consoleErrorsMedian": 2,
      "failedRequestsMedian": 1,
      "domNodesMedian": 20,
      "rootChildrenMedian": 0,
      "bodyTextCharsMedian": 0,
      "transferBytesMedian": 1825734
    }
  },
  "cleanup": {
    "previewPortClosed": true,
    "previewStopMs": 14.12,
    "profilesRemoved": true
  }
}
```

### 7.1 降级口径自检（非交付口径）

为验证“无可用无头浏览器”时的退路，另跑了一次强制降级：

```bash
node scripts/bench_cold_start.mjs --fallback --runs=1
```

同一份 dist 的结果：

| 项 | 值 |
|---|---|
| index.html HTTP | 21.34 ms（2,041 B） |
| 11 个同步资源并行下载 | 177.55 ms |
| 首屏总墙钟 | 198.95 ms |
| 下载总量 | 5,690.81 kB |
| Node V8 `SourceTextModule` 解析（9 个 JS） | 242.22 ms（子进程墙钟 326.66 ms，含启动） |

该口径**不含**渲染、样式计算、FCP、JS Heap、Console Error，不能与本报告 §4 的浏览器
数据直接比较；仅证明降级路径可用。自检中发现并修复了“把 CSS 误传给 V8 解析”的脚本
缺陷（现已只解析 `refs.syncJs`）。

## 8. 复现与清理

```bash
# 默认 3 次；--runs=5 可测 5 次；--fallback 可强制降级口径自检
node scripts/bench_cold_start.mjs

# 强制降级口径自检（无浏览器环境）：HTTP 下载 + V8 解析
node scripts/bench_cold_start.mjs --fallback --runs=1
```

- 脚本退出码：成功 0，失败 1；失败时同样执行 `finally` 清理。
- `SIGINT`/`SIGTERM`：清理 preview 进程组、Chrome 进程组与临时 profile 后以 130/143 退出。
- 端口被占用时脚本直接报错退出，不会杀掉外部进程。
- 临时 profile：`<os.tmpdir()>/binder-bench-profile-*`，每轮删除；preview 端口 14200
  在本轮结束后已关闭。

## 9. 结论与建议

1. **分包有效，但收益在缓存而不在首屏字节**：入口 chunk 比基线小 45.89%，业务改动时
   重复下载 gzip 从 1,717.43 kB 降到 852.97 kB；首屏总量仍为 5.69 MB / 1.77 MB gzip。
2. **冷启动在纯浏览器壳层约 0.58 s DCL / 0.58 s 墙钟**，Heap（GC 后）约 10.33 MiB；
   但应用未渲染工作台，不能作为桌面 WebView 首屏可用时间。
3. **下一步必须补桌面 WebView 实测**：在 Tauri 窗口内注入 CDP/远程调试或使用
   `tauri-driver`，采集真实首屏、完整 Heap、渲染进程内存；本次受边界限制未做。
4. **可选优化（需产品/授权）**：
   - 欢迎页不需要 docxml/editor/codemirror/katex 时，将这些 vendor 从同步
     modulepreload 改为路由级/交互级懒加载，预期可削减首屏 1–2 MB；
   - 补 `favicon.ico`，消除唯一的 404；
   - 在 CI 增加体积预算（如首屏 gzip > 1.8 MB 或入口 > 2.9 MB 时告警），
     防止分包收益被后续依赖增长抵消。
5. **基准脚本可作为回归工具**：零新增依赖、自动构建/降级/清理，适合在发布前
   重复执行并与本报告的 JSON 基线对比。
