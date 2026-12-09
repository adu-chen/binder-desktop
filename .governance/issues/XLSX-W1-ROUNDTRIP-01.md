# XLSX W1a 单格往返试验 · Issue Trace 与范围提案

文档状态：A。阶段：W1a 验证。产品负责人已回复「确认批准」。本记录用于锁定 W1 的第一个可独立验收切片。W1b 的 Univer/WKWebView 验证另行锁定。当前活动 DOCX Scope 由原任务持有。

1. **用户可见症状。** 工作区能预览 XLSX；尚无证据证明在三个工作表的副本中只改一个标题后，合并、样式与其他对象全部保留。
2. **入口点。** 当前只读入口为 src-tauri/src/prv/routes.rs 的 route_table_data → src-tauri/src/doc/table_preview.rs 的 xlsx_to_sheets。试验拟从 DOC 所属测试入口运行，读取源样本并向临时目录输出 XLSX。生产编辑入口属于 W2/W3。
3. **相关规则。** REQ-CORE-021、REQ-DOC-007 → BR-DOC-DATA-004；原件保护承接 BR-PRV-DATA-001、DOC 唯一转换通道 X-SEQ-004、工作区文件约束 X-FORBID-004。生产提交与工作区身份分别在 W2 兑现。
4. **相关链路。** PRV-VIEW 是基线对照；试验核验 DOC-CONVERT 的包语义。ED-EDIT → WS-SAVE 属于后续集成。
5. **生产者块。** 现有 BR-PRV-DATA-002-IO-PRV-PRV-VIEW-004 位于 src-tauri/src/doc/table_preview.rs，产出字符串矩阵。单格 OOXML 写回没有已登记生产者，W1a 对源包直接取证。
6. **消费者块。** src/components/prv/TablePreview.tsx 消费现有值预览。新写回输出由包差异比较、独立读取器和 Excel 验收消费；现阶段没有工作簿编辑消费者块。
7. **空规则块。** 上述解析块有规则。待建试验未使用 DOCX XML 辅助块，不为既有工作簿规则登记虚构实现。
8. **boundary 假设。** 现有解析边界仅输出限额只读矩阵，无 document_snapshot 或 lifecycle_assumption 扩展字段。试验基线是完整源包摘要，不使用预览矩阵重建文件。
9. **运行时假设。** 上述解析块未声明 caller_context/runtime_guard。试验只读固定样本，在唯一临时目录生成候选文件；原件路径和输出路径必须不同。跳过 Excel 实测时须记录外部验证缺口。
10. **不变量风险。** XML 重建可丢失兄弟节点、xmlns 或样式；合并区的非锚格不能当作普通可编辑格；ZIP 清单相同也可能误改 worksheet 内容。对指定普通格作精确定位，比较其余节点及所有无关部件，并在实际写入前后核对原件摘要。
11. **验证计划。** 使用 DOC 内联 Rust 测试及包内比较，覆盖成功、目标缺失、源/目标相同和中途失败。收集源包→试验补丁→重读→独立应用重开的步骤证据；试验无正式 UI 保存日志。运行准确 changed_files 的 test:plan、test:related、只读治理审计；无新增空规则块时无需 triage。独立 Excel 验证单列。

## Scope Lock · 已确认

- **允许文件**：src-tauri/src/doc/mod.rs（仅测试模块声明）、src-tauri/src/doc/xlsx_roundtrip_probe.rs（拟新增，测试态改写与比较）、本 Issue Trace 与 docs/01_modules/ED/xlsx/A-VAL-X-V-07_XLSX功能实现矩阵.md（登记实际证据）。源样本只读。沿用现有 zip、quick-xml、calamine、sha2。该布局沿用已登记的 DOC 路径，代替早期建议中的 examples 入口。
- **试验基线**：仓库根目录《src-tauri/tests/fixtures/three_sheet_merges_sample.xlsx》，SHA-256 为 b7500950c6f20f75c285e42f9b23f9e69146791ef3408a85af65c14d68b3ea2f。候选改动为第一张表 E3 的 inlineStr 表头，执行前检查该格不在合并区。验证三个工作表、266 个合并区、样式引用、同部件其余节点及其他 ZIP 部件。
- **排除范围**：产品写入路由、原件、ED/AG/DE 网格代码、前端依赖及活动 DOCX Scope。测试日志不得充当五条生产规则的实现证据。
- **集成条件**：独立工作树须包含已审阅的 XLSX 设计与生成索引。当前主工作树有其他在途修改，另行确认实施基线及 Scope。试验通过后才决定生产补丁路线。

## 本轮文档及治理自检

6 项 XLSX 需求均有唯一权威定义，6 条映射指向 5 个唯一正式规则，索引已生成。5 个规则缺少生产代码承接，是审计中仍待关闭的功能缺口。活动 docs 范围内的 triage 登记保留，重复键已清除。治理测试 30/30；预览相关三份前端测试合计 65/65；DOC 预览 Rust 测试 2/2。上述结果均不构成 W1a 或 XLSX 编辑验收。当时待办为生产规则承接、W1a Scope 确认、W1b 依赖与实机验证、Excel 独立重开证据。

收尾复核：按本轮三个交付文件运行 test:plan 通过；test:related 所选全仓审计失败。除五条工作簿规则缺生产引用及测试覆盖注释，共享工作树还有 9 个 AG 生产文件缺审计标注（compaction.rs、token_meter.rs 及 core/ 下的 7 个文件），属并行 AG 任务。对照样本 E3 已核实为非合并单元格。

## W1a 实施与证据

获批后以 3505022 建立 codex/xlsx-w1a 独立工作树，带入已审阅的 XLSX 文档、治理索引和配套测试基线。DOCX 活动 Scope 继续由原任务持有。测试态 DOC 模块使用现有 zip、quick-xml、calamine、sha2，未新增依赖。按单元格坐标定位简单 inlineStr，以 XML 文本边界替换内容；其余 ZIP 部件走 raw copy。输出先写独立临时包，再排他发布新文件。

| 项目 | 实际结果 |
|---|---|
| 文件与内容 | 源 59,741 字节，副本 59,575 字节。第一张表 E3 从“内化 OOXML 引擎 具体实现（含子选项）”改为“W1a <单元格> & 校验”，包含中文及需要转义的 XML 字符 |
| 包内核对 | 16 个 ZIP 条目的名称、顺序一致，15 个部件内容逐字节相同。sheet1.xml 仅目标文本有字节差异。独立 Python XML 比对将 E3 恢复成原文后，两份工作表树相等 |
| 合并与样式 | 三表合并数量为 55、60、151；带样式引用的格数为 1698、373、634。全部保留。原件 SHA-256 与试验基线一致，副本为 e4350d1592bb30917302556b8138af78d0ff3d25da9253acfa030557c62ccaa7 |
| 独立读取 | Binder calamine 路径重读三表、无截断、E3 正确。LibreOffice Calc 独立打开副本并导出 CSV，CSV 的 E3 与目标文本一致。Calc 在无界面环境提示字体缓存不可写，未验证视觉布局。未在本机找到 Microsoft Excel，A9 中的 Excel 无修复提示验收仍待执行 |
| 安全边界 | 目标单元格缺失、源与目标为同一文件或硬链接、后续工作表 XML 损坏时覆盖相应失败路径。对失败前已经写入部分 ZIP 条目的情况，要求输出目录无候选残留、原件内容不变 |
| 能力边界 | 本次针对已知工作表部件的普通 inlineStr 表头。共享字符串、富文本、公式、数字类型、未知扩展、真实保存并发以及网格输入仍按后续工作包验收 |

### Task Runtime Report

- task_type：CODE_CHANGE，仅测试态 DOC 与证据。四文件影响计划通过。W1a 定向 Rust 4/4 通过，包含完整成功、缺格、同路径/硬链接与中途 XML 失败。
- 自检：普通格改写与 BR-DOC-DATA-004 对齐，产品能力矩阵第 12/20 行已更新。ZIP 部件内容与 XML 的验证均通过；另查到三个目录项的 external_attr 与原包有差异，W2 设计需明确 ZIP 元数据透传范围。
- 选择器验证：对齐隔离树前端源码与其测试基线后，完整前端一次 832/832 通过；沙箱外重跑出现 AG 会话删除与两项 HTML 编辑器回归失败（829/832）。完整 Rust 在允许本机端口后 619/620，通过所有 W1a 用例；余下一项为分支基线 AG 提示词测试缺 data-binder-editable。项目级 test:related 未通过。
- 隔离树已重新生成 ADUS。只读审计确认 DOC 规则有测试引用，五条 XLSX 规则仍无生产代码承接，另四条无测试覆盖注释，并行 AG 的九个文件缺治理标注。测试态试验不登记为产品实现。主工作树不引入试验代码或其派生索引。
- unresolved_items：Microsoft Excel 实机重开、实际渲染和公式未验证；未达到 READY。下一工作包为单独范围的 W1b，验证真实 WKWebView 网格输入/粘贴/撤销。

试验代码位于独立分支 codex/xlsx-w1a，提交 d758357。
