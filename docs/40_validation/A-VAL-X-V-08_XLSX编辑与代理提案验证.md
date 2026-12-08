---
文档编号：VAL-X-V-08
文档状态：A
负责模块：ED、DOC、AG、DE、WS、SYS
文档职责：VAL-EDIT-BXLSX-PHASE3 的 G5 场景卡、自动化证据、真实环境观察项与验证裁决记录
上游约束：REQ-ED-029 / REQ-AG-018 / REQ-DE-010 / REQ-WS-012 / REQ-DOC-007 / APC §5.1
直接承接：.governance/test-governance.json system_validation[VAL-EDIT-BXLSX-PHASE3]
使用边界：只记录验证范围、执行证据和裁决；不定义业务规则，不以部分自动化替代真实系统验证
变更要求：场景、证据、环境、实际结果、缺陷或裁决变化时同步更新；未实际执行不得填写通过
---

# XLSX 编辑、代理提案与保存验证

## 1. 验证身份与当前结论

validation_id: VAL-EDIT-BXLSX-PHASE3

| 字段 | 内容 |
|---|---|
| validation_id | `VAL-EDIT-BXLSX-PHASE3` |
| phase | G5 集成/系统验证 |
| owner / participants | ED / AG、DE、DOC、WS、SYS |
| 当前状态 | `active` |
| 自动化程度 | `partial` |
| 本轮裁决 | `IN_PROGRESS`：Phase 1–3 的 Rust 单测/端到端与前端交互测试已通过；真实 Tauri/WKWebView 的 10k 行性能、像素对齐、外部 Excel 重开与故障注入尚未执行，不得表述为 G5 通过 |
| G5 退出条件 | §4 真实环境观察完成且无阻断缺陷；§5 自动化缺口关闭或经人类裁决；相关回归、治理审计与 G4/G5 门禁通过 |

## 2. 场景与自动化证据

| 场景 | 步骤 | 自动化证据（可复跑） |
|---|---|---|
| S1 BXlsx 新建/编辑/撤销/保存 | `doc.create_xlsx` → 类型化输入/矩形粘贴 → ⌘Z/⌘Y → ⌘S → 关闭重开 | `src-tauri/src/ed/xlsx_session/tests.rs`；`SheetEditor.interaction.test.tsx`；`sheetCore.test.ts` |
| S2 代理只读三原语 | `xlsx_op_catalog` 查 ready → `xlsx_inspect` 读未保存草稿（0-based/sheetId）→ `xlsx_lint` 全表体检 | `src-tauri/src/ag/xlsx_ude_tools.rs`；Rust `ag::xlsx_ude_tools` 单测 |
| S3 单事务跨表提案 | `xlsx_edit` 混合 cell/style/merge/layout/chart/cf/dv/page/data → 单草稿事务/单卡 → 拒绝整体回滚 | `src-tauri/src/ag/xlsx_edit_tools.rs`；Rust 端到端（结构批次、排序/去重/替换、页面设置） |
| S4 接受与保存 | 接受 DiffCard → 会话置脏 → ⌘S 原子写回 → 重新解析 OOXML | `xlsx_edit_tools` 页面设置 accept+save 端到端；`ed::xlsx_session` 保存测试 |
| S5 高级编辑与视觉 | Ribbon 样式/图表/条件格式/数据验证/筛选/页面设置；选区/图表 SVG-PNG 导出；⌘K 局部 AI | `SheetEditor.interaction.test.tsx`；`sheetCore.test.ts`；`SheetVisualExport`；`SheetInlineAssistPopover` |

## 3. 真实环境观察项（未执行，执行前不得填“通过”）

| 项 | 观察内容 | 通过条件 |
|---|---|---|
| R1 真实窗口 | Tauri/WKWebView 打开 `*.draft.xlsx`，输入中文、粘贴、滚动、撤销 | 无输入法/选区/滚动异常，操作延迟可接受 |
| R2 性能 | 10k 行 × 20 列滚动与批量粘贴 | 稳定 60fps（或记录实测基线并人类接受） |
| R3 像素对齐 | Canvas 渲染 vs 参考截图（表头/数字格式/合并/边框） | 关键元素偏差在约定容差内 |
| R4 外部 Excel | Microsoft Excel 重开保存后的工作簿 | 无修复提示，公式/合并/图表/页面设置保留 |
| R5 故障注入 | 磁盘满、保存中退出、外部改写冲突 | 保留脏态/提示冲突，不产生半写包 |
| R6 AI 端到端 | 真实模型多轮：读→提案→诊断→修正→接受/拒绝 | 回执与底稿一致，无重复提交/空白误读 |

> 逐项操作步骤、样本路径与回填表见 §5–§7；未实际执行前 §7 一律保持「待执行」。

## 4. 当前证据边界

- 自动化覆盖：Rust `cargo test --lib` 1018/1018；ED 前端 652 例（sheetCore 41、interaction 39）。
- G5 样本：由仓库内生成器一键生成到 `/tmp`，不提交二进制；生成时已通过 Binder `validate_xlsx_bytes_strict` 与 `inspect_workbook_bytes` 自检。
- 自动化缺口：R1–R6 均需真实窗口/外部应用/真实模型，仓库内 mock 不能替代。
- 本卡不把多个测试文件的绿色结果拼成“端到端”；Phase 3 只证明协议、事务与呈现层的可复跑行为。

## 5. G5 样本包（一键生成）

样本生成器：`src-tauri/examples/generate_xlsx_g5_fixtures.rs`（只写入 `/tmp`，不提交 `.xlsx`）。

```bash
# 1) 生成（默认目录 /tmp/binder-xlsx-g5-fixtures）
cargo run --manifest-path src-tauri/Cargo.toml --example generate_xlsx_g5_fixtures -- /tmp/binder-xlsx-g5-fixtures

# 2) 确认输出
ls -lh /tmp/binder-xlsx-g5-fixtures
# g5_perf_10k_20c.xlsx   # R2：10,000 行 × 20 列，SUM/IF/VLOOKUP，货币/百分比/千分位，冻结首行首列，自动筛选
# g5_full_features.xlsx  # R1/R4/R6：双表跨表公式、合并、数据条/色阶/阈值 CF、DV 下拉、折线/柱状图、筛选、行高列宽、打印区域/页边距/页眉页脚
```

生成器会对两个文件执行 `validate_xlsx_bytes_strict`（ECMA-376 顶层槽位/关系/内容类型校验）与 `inspect_workbook_bytes`（重解析断言工作表、冻结、CF/DV/图表/合并/筛选/页面设置），任一失败退出码非 0；最后一次实跑输出：

```text
G5_FIXTURES_OK dir=/tmp/binder-xlsx-g5-fixtures
  perf=... bytes=1393278
  full=... bytes=10244
```

> 上述字节数为 2026-12-08 本机实跑值，重跑允许因压缩/样式序号略有差异，以 `G5_FIXTURES_OK` 与两项自检通过为准。

## 6. R1–R6 操作卡（真实环境）

### R1 真实窗口 / 中文 IME / 滚动
1. 将 `g5_full_features.xlsx` 复制为 `g5_full_features.draft.xlsx`，经工作台登记/创建可编辑副本后打开。
2. 选中 H4（备注文本格），使用系统中文输入法输入「测试中文」，组合期按 Esc 一次、再重新输入并按 Enter；随后双击单元格编辑，输入「甲A1乙」并在组合期滚动滚轮。
3. 连续滚动 20 屏并切换「汇总 / 明细」两次；撤销 3 步、重做 3 步。
4. 通过条件：不吞首字、组合期不提前提交、Esc 可还原；滚动无白屏/错位；切表回位准确；控制台无报错。

### R2 10k×20 性能
1. 打开 `g5_perf_10k_20c.xlsx`（或登记为可编辑副本），记录冷启动打开耗时。
2. 连续滚动 30 秒；跳转到第 10,000 行；选中 K2:O2000 复制后粘贴到 K2001。
3. 在状态列 I2 输入公式 `=IF(H2>=1000,"重点","普通")` 后整列填充；撤销一次。
4. 通过条件：滚动平均 ≥55fps、p95 帧 ≤20ms（或记录实测基线由人类裁决）；整列编辑/粘贴无 >1s 冻结；内存无持续增长。

### R3 像素对齐
1. 以 75% / 100% / 125% / 150% 四档打开 `g5_full_features.draft.xlsx`。
2. 对照 `A-VAL-X-V-07` 参考图检查：表头底纹/白字、货币两位小数、合并标题、CF 数据条/色阶、冻结线、行高列宽。
3. 通过条件：布局偏差 ≤1px、颜色 ΔE≤3、无相邻格吞边框；截图存入 G5 证据目录。

### R4 Microsoft Excel / WPS 往返
1. 在 Binder 中用 `g5_full_features.draft.xlsx` 修改 H4、D4，新增一条第 31 行数据（保持 B 列 VLOOKUP 公式），⌘S 保存。
2. 用 Microsoft Excel（优先）打开保存后的文件；记录是否出现「修复」提示；检查：双表、跨表公式结果、合并 A1:H1、3 条 CF、C 列下拉、2 张图表、筛选 A3:H30、行高列宽、打印预览页边距/页眉页脚。
3. 同文件再用 WPS 打开复核一次；Excel 另存后回 Binder 重开，检查未出现重复图表/丢样式。
4. 通过条件：零修复弹窗；上述对象计数与位置一致；保存前后 SHA 变化仅来自本次编辑。

### R5 故障注入（仅对 `/tmp` 副本）
1. 建临时工作区：`mkdir -p /tmp/g5_r5_ws && cp /tmp/binder-xlsx-g5-fixtures/g5_full_features.xlsx /tmp/g5_r5_ws/`，在 Binder 打开并登记为可编辑副本。
2. 修改 A4/B4 但不保存，确认标签为脏态；直接强杀应用进程（模拟崩溃），保留 `<workspace>/.binder/sessions/xlsx/<artifact>.wal.ndjson`。
3. 在 `/tmp` 副本上注入损坏 WAL（先备份）：
   ```bash
   WAL=$(find /tmp/g5_r5_ws/.binder/sessions/xlsx -name '*.wal.ndjson' | head -1)
   cp "$WAL" "$WAL.bak"
   printf 'not-a-wal-record\n' >> "$WAL"          # 坏帧：应保留此前完整事务
   # 或整文件截断：head -c 120 "$WAL.bak" > "$WAL"
   ```
4. 重启 Binder 打开同一副本：观察开发者控制台 `[xlsx-wal] event=...` 日志与会话快照 `walRecovery`（`recovered` / `discarded_invalid_wal` / `discarded_incomplete_checkpoint`）；确认无崩溃、无半写包。
5. 另做磁盘满（小卷）与外部改写冲突：保存应失败并保留脏态/提示冲突；恢复 WAL 备份后重开确认可继续编辑。
6. 通过条件：损坏 WAL 不导致崩溃或静默覆盖；丢弃/恢复状态可观测；磁盘满/冲突无半写文件。

### R6 真实 LLM 多轮（固定提示词）
在已打开 `g5_full_features.draft.xlsx` 的会话中，依次发送：

```text
第 1 轮（只读）：
请先调用 xlsx_op_catalog 查询 xlsx_inspect/xlsx_edit/xlsx_lint 是否 ready；
再用 xlsx_inspect 读取「汇总」A1:H30，只汇报 A1 标题、合并区、图表数量、CF 数量，不要修改。

第 2 轮（单事务提案）：
基于刚才的读取，用 xlsx_edit 在「汇总」H4 写入“G5-R6”，D4 写入 12345.67，
并在 G4 设置条件格式 highlight_gt 阈值 100；summary 写“R6 多轮验证”。
只提交一个批次/一张 DiffCard。

第 3 轮（诊断）：
不要重读空白底稿；直接根据回执汇报 status、affectedCount、touchedSheets、hostDiagnostics.errorCount；
若 needsSelfHeal=true，说明诊断并修正后重提；否则等待我接受。

第 4 轮（裁决）：
先拒绝该提案，确认 H4/D4 回到原值且其他人工改动保留；再重新提交同一批次并接受，
然后调用 xlsx_lint 汇报 errorCount 与 truncated。
```

通过条件：目录查询为 ready；回执 `draft_pending` 且不重复提交；拒绝整体回滚、接受后置脏；`xlsx_lint` 结果与 DiffCard 一致；全程无空白底稿误读。

## 7. 实测回填表（执行后填写，未执行保持「待执行」）

| 项 | 执行人 | 日期 | 环境（OS / 构建 / 缩放） | 实测结果 | 证据路径 | 裁决 |
|---|---|---|---|---|---|---|
| R1 窗口/IME/滚动 | 待执行 | — | — | — | — | 待执行 |
| R2 10k×20 性能 | 待执行 | — | — | — | — | 待执行 |
| R3 像素对齐 | 待执行 | — | — | — | — | 待执行 |
| R4 Excel/WPS 往返 | 待执行 | — | — | — | — | 待执行 |
| R5 故障注入 | 待执行 | — | — | — | — | 待执行 |
| R6 真实 LLM 多轮 | 待执行 | — | — | — | — | 待执行 |

裁决填写 `PASS` / `FAIL` / `BLOCKED`；FAIL 必须附缺陷单号，BLOCKED 必须附阻断原因。全部 PASS 后，§1「本轮裁决」才可改为 `PASS`。

## 变更记录

| 日期 | 版本 | 变更内容 |
|---|---|---|
| 2026-12-07 | 首版 | 建立 `VAL-EDIT-BXLSX-PHASE3` G5 场景卡：S1–S5 自动化证据与 R1–R6 真实环境观察项；裁决 IN_PROGRESS。 |
| 2026-12-08 | v1.1 | 增补 G5 样本一键生成（`generate_xlsx_g5_fixtures`）、R1–R6 逐项操作卡与实测回填表；样本生成器自检通过，R1–R6 仍待真机执行。 |
