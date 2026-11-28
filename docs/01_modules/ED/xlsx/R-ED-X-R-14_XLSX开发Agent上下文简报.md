---
文档编号：ED-X-R-14
文档状态：R
负责模块：ED
文档职责：面向电子表格（XLSX）预览与编辑开发 Agent 的专属上下文简报，将跨格式工程范式精确映射为工作簿领域约束与反照搬红线
上游约束：CORE-C-P-01、ED-M-D-04、SYS-I-P-05、ED-X-R-12
直接承接：XLSX（BXlsx）预览与编辑后续阶段开发
使用边界：本简报仅作开发引导与上下文对齐（状态 R）；产品范围、协议与当前接入证据以 A-ED-M-D-04、A-SYS-I-P-05 和 A-VAL-X-V-07 为权威源
变更要求：XLSX 引擎地基、协议或功能实现矩阵更新时同步核对
---

# XLSX（电子表格）预览与编辑开发 Agent 上下文简报

> **投喂说明**：阅读本简报前，必须先完整阅读总纲 [R-ED-X-R-12_多格式预览与编辑工程范式.md](../R-ED-X-R-12_多格式预览与编辑工程范式.md)。
> 总纲约束你“必须达到与 DOCX 同等的工程水准”，本简报约束你“**如何按电子表格的强类型网格与公式依赖本质去实现，绝不把表格做成富文本文档里的 HTML Table**”。

---

## §1 XLSX 的本质模型（为什么它不是 DOCX）

XLSX 是**稀疏二维强类型数据网格 + 公式有向无环图（DAG）+ 共享样式/字符串索引包**：
- **强类型单元格模型**：每个单元格不是一段纯文本，而是 `(rawInput, valueType, cachedValue, formula, styleIndex/numFmt)` 的组合。**典型试金石**：以文本格式输入的 `00123` 必须保持文本类型与前导零，重开后绝不能被静默变成数值 `123`；布尔、空白、数值、错误值（`#DIV/0!`、`#REF!`）与公式必须严格区分。
- **公式与缓存双态**：单元格既保存公式表达式（`<f>`），也保存上次计算结果缓存（`<v>`）。编辑上游依赖格时，下游公式格必须重算或显式标为过期，防止呈现陈旧假数据。
- **大规模稀疏矩阵与共享表**：真实工作簿动辄数千行、数百个合并区域与数千条样式引用（如 `A-VAL-X-V-07` 记录的 266 个合并区域、2705 个样式引用）。字符串集中在 `xl/sharedStrings.xml`，样式集中在 `xl/styles.xml`（`xf`/`numFmt`），合并区在 `<mergeCells>`。
- **事务级网格交互**：矩形复制/粘贴（TSV）、批量清空、跨表切换、整批撤销/重做、中文 IME 组合输入态，是表格编辑的刚性体验基线。

---

## §2 禁止照搬 DOCX 的 6 条红线（Anti-Patterns）

开发 XLSX 时，以下 DOCX 模式**严禁直接套用**：

1. **禁止用 TipTap / ProseMirror 或全量 HTML `<table>` 承载生产网格**：当前 `SheetEditor.tsx` 里的 `MAX_RENDER_ROWS=200 / MAX_RENDER_COLS=50` HTML `<table>` 仅是 Phase 0 脚手架；正式生产必须采用**视口虚拟化网格**，避免大表 DOM 爆炸和滚动卡顿。
2. **禁止将所有单元格值扁平化为字符串**：只读预览早期 `prv.table_data` 的值投影把整数/布尔/文本统一转成字符串，这**绝对不能**作为编辑真值。编辑模型必须一等公民支持 `string`（含前导零文本）、`number`、`boolean`、`empty`、`formula`、`error`。
3. **禁止重写整张 `sheetN.xml` 或暴力覆盖 `styles.xml` / `sharedStrings.xml`**：未改单元格的样式索引 `s="..."`、合并单元格 `<mergeCells>`、列宽/行高、条件格式、图表、数据校验、批注必须原样保留；修改普通单元格优先局部更新目标 `<c>` 节点（同时正确处理 `sharedStrings` 或 `inlineStr` 策略，且不能破坏 `calcChain.xml`）。
4. **禁止忽视 IME 组合态与矩形操作的原子性**：中文输入法预编辑期间不得提前污染单元格真值或触发多次撤销记录；矩形 TSV 粘贴必须作为**单次原子事务**提交与撤销，越界时整批拒绝不留半截脏数据。
5. **禁止修改公式依赖格后放任旧缓存误导用户**：首版公式（同表引用、四则运算、`SUM`）在依赖格变更后必须即时重算并更新显示值；对于超出首版求值范围的复杂公式，必须保留原公式表达式与原缓存或显式标示过期，绝不静默清空公式。
6. **禁止在原生 `.xlsx` 上就地写盘**：`APC §1` 明确规定**不做 Excel 原件就地编辑**；原生 `.xlsx` 只读预览，编辑只能从新建工作簿或显式创建 `*.draft.xlsx`（`BXlsx` / `TERM-DOC-007`）开始。

---

## §3 9 大不变式在 XLSX 上的精确映射

| 总纲不变式 | XLSX 专属落地方案 |
|---|---|
| **1. 原件安全** | 原生 `.xlsx` 在 `PRV` 严格只读（`TablePreview.tsx`）；新建或显式派生 `*.draft.xlsx`（`BXlsx`）进入 `ED` 会话；未知身份文件默认只读。 |
| **2. 原生真值** | `src/xlsxEngine/v2SessionStore.ts` 持有 `baseBytes` + 强类型 `XlsxWorkbook` 模型 + 类型化单元格覆写/操作日志（含撤销栈）；保存成功原子推进 `baseBytes`。 |
| **3. 外科写回与受保护对象** | 仅外科修补被修改工作表的目标 `<row>`/`<c>` 节点与必要公式/共享表/计算链条目；**受保护对象**（未改样式 `xf`、合并区域、图表、透视表、条件格式、数据校验、范围外复杂公式、宏/扩展）原字节透传不丢失。 |
| **4. 稳定锚点** | 工作表用稳定 `sheetId`（不因重命名/换序漂移）；单元格与区域用标准 `A1` / `B2:C3` 坐标及会话版本号 `sessionVersion`（对齐 `A-SYS-I-P-05`）。 |
| **5. 共享内核、隔离运行** | 预览（`PRV`）与编辑（`ED`）逐步收敛共享类型化解析与格式化显示（`numFmt`）内核；虚拟化视口、活动选区、编辑框与会话撤销栈仅属 `SheetEditor`。大表实施视口分页/虚拟化与内存预算控制。 |
| **6. 宿主/保存硬门禁** | 复用 `editorHostRegistry`（`sheet` 槽位）+ `edSessionAdapter`（`bxlsx` 外部宿主单飞保存与 `saveAllOpenDocuments`）+ `binder:doc-restored` 幂等重载；**必须补齐 Rust 侧 XLSX 包校验器**（校验 `workbook.xml`、sheet `.rels`、`[Content_Types].xml`、目标 XML well-formed）+ 磁盘基线冲突检测（`WS_SAVE_CONFLICT`）+ 原子写。 |
| **7. 人机同源与能力清单** | 未保存手工输入对同一会话的 Agent 立即可见；Agent 按 `sheetId` + 区域 + 版本读取并提交值/公式/清空提案（整批试算 + 预算控制）；表内 Diff 预览写入 `LogicalState` 并生成 `DiffCard`，拒绝只撤回提案且保留用户后续对其他单元格的输入；建立 `bxlsx-agent-capabilities.json`。 |
| **8. 样式/格式还原** | 尊重 `styles.xml` 中的 `numFmt`（日期/货币/百分比/文本 `@`）、对齐、字体、填充、边框与列宽/行高，区分展示文本与编辑态原始输入。 |
| **9. 真样本量化收口** | 覆盖 `A-VAL-X-V-07` A1–A10 全验收项及含多表/合并区/复杂样式的真实工作簿；在 **Microsoft Excel** 与 **LibreOffice Calc** 实测重开，核对无修复弹窗、类型保真（`00123`）、公式值正确、266+ 合并区与数千样式零丢失。 |

---

## §4 当前仓库已有地基清单（可直接复用，勿重复造轮子）

在动手前，务必先读懂以下已存在的生产代码与设计文档：
- **需求、协议与实现矩阵（权威源）**：
  - [A-ED-M-D-04_工作簿编辑需求.md](A-ED-M-D-04_工作簿编辑需求.md)（`REQ-ED-029`）
  - [A-SYS-I-P-05_标准XLSX工作簿协议.md](../../SYS/xlsx/A-SYS-I-P-05_标准XLSX工作簿协议.md)（会话、操作与冲突协议）
  - [A-VAL-X-V-07_XLSX功能实现矩阵.md](A-VAL-X-V-07_XLSX功能实现矩阵.md)（20 项能力当前真实进度与证据）
- **前端预览与编辑脚手架**：
  - [TablePreview.tsx](../../../../src/components/prv/TablePreview.tsx)（只读预览）
  - [SheetEditor.tsx](../../../../src/components/ed/SheetEditor.tsx)（已接 `edSessionAdapter`、`EditorStatusBar`、`binder:doc-restored`，当前为 200×50 DOM 脚手架，待升级虚拟化网格与完整交互）
  - [src/xlsxEngine/index.ts](../../../../src/xlsxEngine/index.ts) & [v2SessionStore.ts](../../../../src/xlsxEngine/v2SessionStore.ts)
- **后端地基**：
  - [src-tauri/src/doc/table_preview.rs](../../../../src-tauri/src/doc/table_preview.rs)
  - [src-tauri/src/ag/spreadsheet_tools.rs](../../../../src-tauri/src/ag/spreadsheet_tools.rs)
  - `docService.openXlsxPackage` / `save_ooxml_package` 通道

---

## §5 建议推进顺序与关键验收哨卡

1. **强类型模型与外科写回闭环（W1–W2）**：把 `xlsxEngine` 从字符串值升级为强类型单元格模型（文本/数值/布尔/公式/空）；完善外科 XML patch 保留未改合并区、样式引用、共享表与图表；补齐 Rust XLSX 包硬校验器 + 合法空包新建与 `*.draft.xlsx` 派生入口。
2. **虚拟化网格与核心交互（W3）**：将 `SheetEditor` 升级为高性能虚拟化网格；打通 IME 组合安全提交、类型化输入（`00123` 文本锁定）、矩形 TSV 复制粘贴（整批原子/越界拒绝）、跨表切换与会话级整批撤销重做。
3. **基础公式引擎（W4）**：实现同表引用、四则运算与 `SUM` 的解析、依赖追踪、即时重算与写回；超出首版范围的公式安全保留并标示缓存状态。
4. **AgentEdit 与 Diff Edit 共享会话（W5）**：打通按 `sheetId`/区域/版本读取未保存手工输入、整批试算提案、表内范围 Diff 预览、按提案精准撤回（不误伤用户后续对其他格的编辑），沉淀 `bxlsx-agent-capabilities.json`。
5. **故障恢复与 Excel 真样本收口（W6 + Phase 4）**：覆盖磁盘冲突、另存副本、放弃重载、时间轴幂等恢复；在 Microsoft Excel 与 LibreOffice Calc 完成 A1–A10 真机往返核验，更新 `A-VAL-X-V-07` 与诚实能力分级表。

---

## 变更记录

| 日期 | 版本 | 变更内容 |
|---|---|---|
| 2026-11-28 | v1.0 | 初版：基于总纲 `ED-X-R-12` 与当前仓库 `SheetEditor`/`xlsxEngine`/`A-VAL-X-V-07` 地基，制定 XLSX 开发 Agent 专属简报。 |
