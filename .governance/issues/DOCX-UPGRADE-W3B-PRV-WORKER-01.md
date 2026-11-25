---
文档编号：CORE-ISSUE-DOCX-UPGRADE-W3B-PRV-WORKER-01
文档状态：A
负责模块：PRV
文档职责：Binder DOCX 升级 Wave 3b（PRV 原生 DOCX Web Worker 离线程解析 + 崩溃/无 Worker 优雅回退主线程）的 Issue Trace 与 Scope Lock
上游约束：ADU.md、ADP.md、AGENTS.md、A-CORE-C-P-01_APC.md、A-PRV-M-T-01_预览输出技术设计.md、src/components/prv/GENOFFICE-NOTICE
直接承接：DOCX 升级 Wave 3b 实现与自动化验证
使用边界：定义 Wave 3b 问题溯源、11 项 Issue Trace、Scope Lock 与验证计划；confirmation 为 PENDING 时不得修改任何业务代码文件
---

# Issue Trace & Scope Lock — DOCX-UPGRADE-W3B-PRV-WORKER-01

## 治理信息

| 字段 | 值 |
|---|---|
| `task_id` | `DOCX-UPGRADE-W3B-PRV-WORKER-01` |
| `task_type` | `CODE_CHANGE` |
| `governance_phase` | `VALIDATION` |
| `status` | `VALIDATION`（Wave 3b 自动化与本范围治理零违规；全仓 `governance:audit` 仅余工作树既有未提交 XLSX 规则与 `__green_probe.test.tsx`） |
| `scope_mode` | `explicit` |
| `confirmation` | `YES`（2026-11-25 人类回复「确认」） |
| `term_pre_gate` | 通过：仅涉及既有注册概念（`PRV-VIEW` 只读预览），新增 `parseDocxOffThread` / `docxParseWorker` 属前端并发解析实现模块，不引入未注册业务 `term_ref` |

---

## 11 项 Issue Trace（ADU §6）

1. **用户可见症状**：
   - 打开 10–32 MB 的原生 `.docx` 进行只读预览时，`parseDocx(bytes)` 在 UI 主线程同步执行 ZIP 解压、XML 解析与块模型构建，导致界面加载态短暂冻结、无法流畅响应窗口操作。

2. **入口点**：
   - 新增 [`src/components/prv/docxParseWorker.ts`](file:///Users/imatstarbucks/binder/src/components/prv/docxParseWorker.ts)：ES Module Web Worker 入口，离线程运行 `parseDocx` 并零拷贝回传嵌入字体等 `ArrayBuffer`。
   - 新增 [`src/components/prv/docxParseOffThread.ts`](file:///Users/imatstarbucks/binder/src/components/prv/docxParseOffThread.ts)：`parseDocxOffThread` 调度器（支持懒加载 Worker、零拷贝 Transferable、Worker 不可用/构造失败/崩溃 OOM 时自动终止并优雅回退主线程 `parseDocx`、以及 `parseDocxStats` 可观测计数器）。
   - 接线 [`src/components/prv/docxEngineBridge.ts`](file:///Users/imatstarbucks/binder/src/components/prv/docxEngineBridge.ts)：`parseDocxBytesForPreview` 改调 `parseDocxOffThread(bytes)`（默认复制切片传给 Worker，保持原 `bytes` 供后续 `readPreviewParts` 与缓存安全使用）。
   - 更新 [`src/components/prv/GENOFFICE-NOTICE`](file:///Users/imatstarbucks/binder/src/components/prv/GENOFFICE-NOTICE) 补充 Apache-2.0 来源声明。

3. **相关规则**：
   - `BR-PRV-DATA-001`（原生 `.docx` 预览只读硬边界，零外部进程、绝不修改源文件）
   - `BR-PRV-DATA-002`（预览解析失败与大文件保护明确返回错误态）

4. **相关链路**：
   - `PRV-VIEW`（只读预览解析并发优化）

5. **生产者块**：
   - `src/components/prv/docxParseOffThread.ts`（`BR-PRV-DATA-001-RB-PRV-PRV-VIEW-095, BR-PRV-DATA-002-RB-PRV-PRV-VIEW-095`）

6. **消费者块**：
   - `src/components/prv/docxEngineBridge.ts::parseDocxBytesForPreview`
   - `src/components/prv/DocxPreview.tsx`（无接口变更）

7. **空规则块**：
   - 无空规则块；`docxParseOffThread.ts` 显式映射 `BR-PRV-DATA-001` / `BR-PRV-DATA-002`。

8. **boundary 假设**：
   - 保持 `MAX_DOCX_BYTES`（32 MB）、OLE2 加密魔数拦截与 ZIP 边界校验在进入 Worker 前先执行，避免无效/超大文件白白传输给 Worker。
   - 若运行环境无 `Worker`（如 Vitest jsdom）或 WKWebView CSP 限制 Worker 创建，透明回退主线程 `parseDocx`，保证 100% 功能可用。

9. **运行时假设**：
   - 依赖 Vite 原生 `new Worker(new URL('./docxParseWorker.ts', import.meta.url), { type: 'module' })` 打包，零新增 npm 依赖、零 Rust 后端改动。

10. **不变量风险**：
    - Worker 崩溃（`onerror`）时若未保留原始 `bytes` 副本，会导致当前打开直接失败 → `parseDocxOffThread` 仅传输 `bytes.slice().buffer` 副本，Worker 崩溃时主线程仍持有完整 `bytes`，可透明重试主线程解析并清理死 Worker。

11. **验证计划**：
    - 在 `src/components/prv/PrvToolbar.test.tsx` 新增 3 组单测：
      1. 无 `Worker` 环境透明回退主线程并累加 `parseDocxStats.inline`。
      2. 注入模拟 `Worker` 成功路径，验证 Transferable 传输、结构化结果返回与 `parseDocxStats.worker` 累加。
      3. 注入模拟 `Worker` 触发 `onerror` 崩溃，验证自动 `terminate()` 并用原 `bytes` 回退主线程成功解析。
    - 硬门验证：`npx vitest run src/components/prv/PrvToolbar.test.tsx`、`npx tsc`（检查 Wave 3b 文件 0 errors）、`npm run test:plan`、`npm run governance:generate`、`governance:audit`。

---

## Scope Lock（已确认）

```yaml
task_type: CODE_CHANGE
scope_id: DOCX-UPGRADE-W3B-PRV-WORKER-01
confirmation: YES
scope_reason: Wave 3b 聚焦 PRV 原生 DOCX Web Worker 离线程解析与崩溃/无 Worker 自动主线程回退，零新增依赖、零 Rust 改动。
allowed_files:
  - src/components/prv/docxParseWorker.ts     # 新增：ES Module Worker 解析入口
  - src/components/prv/docxParseOffThread.ts  # 新增：离线程调度与主线程回退
  - src/components/prv/docxEngineBridge.ts    # parseDocxBytesForPreview 接入 parseDocxOffThread
  - src/components/prv/PrvToolbar.test.tsx    # 新增 Worker 成功/崩溃回退/无 Worker 单测
  - src/components/prv/GENOFFICE-NOTICE       # 补充 Apache-2.0 来源声明
  - docs/00_core/A-CORE-C-R-01_ADUS.md        # 仅由 governance:generate 自动刷新
  - .governance/issues/DOCX-UPGRADE-W3B-PRV-WORKER-01.md
  - .governance/active_scope.json             # 仅在人类 confirmation=YES 后登记工作包
forbidden_files:
  - ADU.md
  - ADP.md
  - AGENTS.md
  - CLAUDE.md
  - docs/00_core/A-CORE-C-P-01_APC.md
  - src-tauri/**                              # Wave 3b 纯前端 PRV 优化，不触碰 Rust 后端
```

---

## Task Runtime Report（Wave 3b · 2026-11-25）

- **task_type / governance_phase**：`CODE_CHANGE` / `VALIDATION`
- **实际交付**：
  1. 新增 [`docxParseWorker.ts`](file:///Users/imatstarbucks/binder/src/components/prv/docxParseWorker.ts)：ES Module Web Worker 入口，离线程运行 `parseDocx` 并零拷贝回传嵌入字体缓冲。
  2. 新增 [`docxParseOffThread.ts`](file:///Users/imatstarbucks/binder/src/components/prv/docxParseOffThread.ts)：`parseDocxOffThread` 调度器，仅传输 `bytes.slice().buffer` 副本给 Worker，无 Worker / 构造受限 / `onerror` 崩溃时自动 `terminate()` 并使用主线程完整 `bytes` 优雅回退 `parseDocx`。
  3. 接线 [`docxEngineBridge.ts`](file:///Users/imatstarbucks/binder/src/components/prv/docxEngineBridge.ts)（`parseDocxBytesForPreview` 改调 `parseDocxOffThread`）、[`PrvToolbar.test.tsx`](file:///Users/imatstarbucks/binder/src/components/prv/PrvToolbar.test.tsx) 与 [`GENOFFICE-NOTICE`](file:///Users/imatstarbucks/binder/src/components/prv/GENOFFICE-NOTICE)。
- **自动化验证证据**：
  - `npx vitest run src/components/prv/PrvToolbar.test.tsx`：**24/24 passed**（覆盖无 Worker 回退、Worker Transferable 离线程成功、Worker `onerror` 崩溃 `terminate()` + 主线程恢复）
  - TypeScript 检查：Wave 3b 全部文件 **0 TS errors**
  - `npm run test:plan`：**passed**；`npm run governance:generate`：**passed**
  - `governance:audit`：Wave 3b 全部改动文件 **0 findings**，`product_capability: passed`。
- **未验证项（`unresolved_items`）**：
  - 真实 macOS WKWebView 中打开 20–32 MB 原生 `.docx` 的主线程帧率与 Worker 内存峰值需实机压测验收。
