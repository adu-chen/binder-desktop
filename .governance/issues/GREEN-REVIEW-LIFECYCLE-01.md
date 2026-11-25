# Issue Trace — GREEN-REVIEW-LIFECYCLE-01：GreenReview 随 DiffCard 裁决立即复位

文档状态：A
任务类型：CODE_CHANGE
治理阶段：IMPLEMENTATION
创建时间：2026-11-24

## 1. 用户可见症状

用户接受 DiffCard 后，编辑器正文的绿色增量（GreenReview）仍保留，必须等保存文件才消失；拒绝与失效却已在裁决时复位。用户无法仅凭正文判断一条修改是"已接受待保存"还是"仍待裁决"，同一套 diff 呈现出现两套消失时机，并与 ED-DECOR 契约、BR-DE-STATE-002 的"终态复位"表述不一致。

## 2. 入口点

- `src/services/deService.ts::acceptDiff`：显式接受；草稿路径调用 `de.accept_draft_diff`，后台路径调用 `de.accept_diff`。
- `src/services/deService.ts::rejectDiff`：显式拒绝并回滚已应用草稿。
- `src/services/edService.ts::acceptAppliedPendingDiffsForSave`：保存时把仍有效的 pending 草稿隐式接受。
- `src/services/deService.ts::expireStalePendingForPath` / `deStore.expireLocal`：失效路径。
- `src/store/deStore.ts::toGreenReview` 与 `src/components/ed/Editor.tsx` 的 GreenReview 派生 effect。
- `src/components/ed/extensions/DiffDecorationExtension.ts`：装饰选择与渲染。

## 3. 相关规则

- 既有：BR-DE-STATE-001、BR-DE-STATE-002、BR-ED-STATE-002、BR-CORE-STATE-001、BR-ED-STATE-001、BR-SYS-STATE-008、X-INTER-001、X-FORBID-005、X-FORBID-007。
- 本次不新增规则 ID；修改上述规则文本中"装饰复位时机"的表述，使 accepted / rejected / expired 统一为"裁决或终态成立即复位，保存不另行复位"。
- 与 DIFF-STATE-COMPASS-01 的 `BR-CORE-STATE-001~003` 三分流保持一致：接受仍不改正文、不写盘（草稿路径），只推进卡片生命周期与装饰。

## 4. 相关链路

`DE-DIFF → ED-EDIT → ED-DECOR → WS-SAVE`；
`DE-DIFF → WS-DIFF-APPLY`（未打开文档的后台接受）；
`WS-SAVE → DE-DIFF`（保存触发的隐式接受）。

## 5. 生产者块

- `[BR-DE-STATE-001-RB-DE-DE-DIFF-002]` `src/store/deStore.ts::applyBackendState`：后端 SM-DE-01 裁决态投影。
- `[BR-CORE-STATE-001-API-DE-DE-DIFF-001, BR-CORE-STATE-002-API-DE-DE-DIFF-001, BR-CORE-STATE-003-API-DE-DE-DIFF-001]` `src/services/deService.ts::acceptDiff`：显式接受。
- `[BR-CORE-STATE-001-EFFECT-ED-WS-SAVE-001, BR-CORE-STATE-003-EFFECT-ED-WS-SAVE-001]` `src/services/edService.ts::acceptAppliedPendingDiffsForSave`：保存隐式接受。
- `[BR-SYS-STATE-008-EFFECT-DE-DE-DIFF-008]` `src/services/deService.ts::expireStalePendingForPath`：失效路径。
- 纯派生函数 `src/store/deStore.ts::toGreenReview`（无 @GOV，沿用既有 triage 归类）。

## 6. 消费者块

- `[BR-ED-STATE-002-RB-ED-ED-DECOR-001]` `src/components/ed/extensions/DiffDecorationExtension.ts`：按 blockId 产出 GreenReview 装饰。
- `[BR-CORE-STATE-001-EFFECT-ED-ED-EDIT-001, BR-CORE-STATE-003-EFFECT-ED-ED-EDIT-001, BR-DE-DATA-001-EFFECT-ED-ED-EDIT-001, BR-DE-STATE-001-EFFECT-ED-ED-EDIT-001]` `src/components/ed/Editor.tsx` GreenReview effect：从 deStore 重建 blockId→装饰映射。
- `[BR-DE-DATA-001-RB-DE-DE-DIFF-003, BR-DE-DATA-002-RB-DE-DE-DIFF-003, BR-DE-STATE-001-RB-DE-DE-DIFF-003]` `src/components/de/DiffCard.tsx`：卡片终态与"已接受 · 待保存"文字（行为不变，继续消费终态）。
- `src/components/shell/TabStrip.tsx`：按 `state === "pending"` 投影待裁决 badge（行为不变，接受后计数归零）。

## 7. 路径上的空规则块

未发现路径上的 `rules: []` 块。`toGreenReview` 为纯派生函数，无 @GOV 标注；沿用既有 triage 归类，不新增 @GOV 块。

## 8. boundary 假设

- `toGreenReview`：当前 `DiffCardState → GreenReviewState | null`，accepted/expired 也产出装饰；修改后仅 pending/conflict → pending、validating/applying → applying，accepted/rejected/expired/error → null。输出边界从"卡片 4 态装饰"收紧为"未裁决卡装饰"。
- `Editor` GreenReview effect：当前以 `relPath === openPath && !draftSaved` 构建映射；修改后不再以 `draftSaved` 抑制，仅由 `toGreenReview` 决定。
- `DiffDecorationExtension`：当前 4 态（pending/applying/accepted/expired）；修改后 2 态（pending/applying），终态不产生装饰。
- `DiffCard` / `TabStrip`：卡片状态与 pending 计数语义不变；接受后卡片仍显示"已接受 · 待保存"，标签栏待裁决计数归零，脏态标记仍在。
- 路径块未声明 `lifecycle_assumption=` / `document_snapshot=`；本次不新增，沿用既有 boundary 语义。

## 9. 运行时假设

- deStore 是 diff 裁决态的单源；Editor effect 在 `diffs` 或 `openPath` 变化时重建装饰映射。
- 未激活标签与未打开文档没有挂载中的编辑器；其内容被激活时按当前裁决态重建，不补挂已裁决卡的装饰。
- 接受/拒绝的 state 由后端广播或本地投影更新；绿色消失由裁决态派生，不做"点击即清"的乐观更新。
- `markDraftSaved` 仍只在保存成功后置 `draftSaved`，用于卡片文字、AG 上下文与历史投影，不再影响装饰。
- `applyGreenReview` 只 dispatch 带 meta 的 transaction，不修改 doc、selection 或 dirty。
- 路径块未声明 `caller_context=` / `runtime_guard=`；运行时依赖上述单源与挂载条件。

## 10. 疑似不变量破坏

- X-INTER-001：单源仍成立；需验证不存在 accepted 卡重新进入装饰映射的路径（`alreadyApplied` 恢复只处理 pending）。
- X-FORBID-005：装饰仍只读叠加，不替换 DOM、不阻挡编辑。
- BR-CORE-STATE-001：接受不得改正文或写盘；移除装饰只 dispatch meta transaction。
- BR-DE-STATE-002：expired 立即复位装饰，与规则文本一致；已进入草稿的失效内容会失去灰色标记，卡片仍显示失效原因——该代价已由人类于 2026-11-24 确认。
- 保存失败（隐式接受后）：卡已 accepted、绿色已消失、脏态保留；验证中需确认卡片仍显示"已接受 · 待保存"，不得伪装 saved。
- `draftSaved` 不再承担装饰抑制；实现时需防止保存路径重新引入绿色。

## 11. 验证计划

- 单元：`toGreenReview` 全枚举；`selectDecorations` / `selectPreviewWidgets` 仅对 pending/applying 产出。
- 集成：当前编辑器接受/拒绝；保存；全部接受；保存隐式接受；`open_session` 接受后激活；`background` 接受后打开；`promote` 后接受；expired 后装饰消失；重载/重启。
- 人工 WKWebView 观察（无法自动化的部分）：接受后绿色立即消失、正文保留、标签脏点与卡片"待保存"仍在；拒绝回滚；失效无绿。
- 命令：`npm run test:plan -- --files [...]`、`npm run test:related -- --files [...]`、`npm run governance:generate`、`npm run governance:audit`、`git diff --check`。
- 日志：不新增链路日志；保留 `[de-draft-preview]` 审计事件。

## 12. 文件范围

允许修改：

- 代码：`src/store/deStore.ts`、`src/components/ed/Editor.tsx`、`src/components/ed/extensions/DiffDecorationExtension.ts`、`src/styles.css`。
- 测试：`src/services/deRuntime.test.ts`、`src/components/ed/extensions/EditorExtensions.test.ts`、`scripts/test_governance.test.mjs`（仅在测试计数变化时更新）。
- DE 文档：`docs/01_modules/DE/A-DE-M-S-01_DiffEdit状态机设计.md`、`A-DE-M-T-01_DiffEdit技术设计.md`、`A-DE-M-D-01_DiffEdit功能需求描述.md`、`A-DE-I-P-01_DiffEdit接口协议.md`。
- ED 文档：`docs/01_modules/ED/A-ED-M-S-01_编辑器状态机设计.md`、`A-ED-M-T-01_编辑器技术设计.md`、`A-ED-M-D-01_编辑器功能需求描述.md`。
- Core/SYS 文档：`docs/00_core/A-CORE-C-T-01_三态模型.md`、`docs/01_modules/SYS/A-SYS-C-T-02_前端交互架构与流程总图.md`。
- 验证文档：`docs/40_validation/A-VAL-X-V-04_Agent1.0验证卡.md`、`docs/40_validation/A-VAL-X-V-02_核心编辑与DiffEdit保存验证.md`。
- 治理产物：`docs/00_core/A-CORE-C-R-01_ADUS.md`（生成）、`.governance/issues/GREEN-REVIEW-LIFECYCLE-01.md`、`.governance/active_scope.json`。

禁止修改：

- `ADU.md`、`ADP.md`、`AGENTS.md`、`CLAUDE.md`。
- `src-tauri/**` 的 Rust 逻辑（本次无协议字段/后端行为变化；仅在注释必要时另行申请）。
- 与本改动无直接消费者关系的模块（AG/WS/DOC/PRV/CBT/REF/AST/KB/TPL/ACCT/ENT）。

范围依据：绿色装饰是 deStore 裁决态到 ED 装饰层的纯派生链路；doc 修改只收敛同一生命周期的规则/状态机/协议表述。

## 13. 决策记录（2026-11-24，人类确认）

1. expired 与 accepted/rejected 一样立即去除 GreenReview。
2. "接受"包含保存触发的隐式接受、"全部接受"、关闭流程"接受全部并保存"。
3. 删除 `accepted` 绿增态（类型/CSS/测试同步收敛）。
4. 已裁决卡在非当前标签或未打开文档中不补挂绿色；接受后正文保留、脏态保留、卡片显示"已接受 · 待保存"。
5. 覆盖 `replace_block` / `block_ops` / `style_ops` / `table_ops` / `image_ops` / `replace_document` 全类型。
6. 不新增"已接受未保存"的额外提示。

## 14. Task Runtime Report — GreenReview 随 DiffCard 裁决复位

task_type: CODE_CHANGE
governance_phase: IMPLEMENTATION
final_state: BLOCKED
issue_trace: GREEN-REVIEW-LIFECYCLE-01

changed_files:

- `src/store/deStore.ts` # GreenReviewState 收敛为 2 态；toGreenReview 对 accepted/rejected/expired/error 返回 null；markDraftSaved 只保留落盘效果。
- `src/components/ed/Editor.tsx` # 绿图不再以 draftSaved 抑制；注释同步。该文件另有工作区既有未提交修改（HTML 投影/内联辅助），非本任务改动。
- `src/components/ed/extensions/DiffDecorationExtension.ts` # 4 态→2 态；accepted 预览 widget 特判移除；注释同步。
- `src/styles.css` # 删除 `.green-review-accepted` / `.green-review-expired` / `.green-review-preview-expired`。
- `src/services/deRuntime.test.ts` # toGreenReview 全枚举；accepted 即时无装饰、保存只标记落盘。
- `src/components/ed/extensions/EditorExtensions.test.ts` # 装饰 2 态与 applying 预览 widget 断言。
- `docs/01_modules/DE/A-DE-M-S-01_DiffEdit状态机设计.md` # 新增 §2.3 生命周期表；userAccept/userSave/saved/三路径同步。
- `docs/01_modules/DE/A-DE-M-T-01_DiffEdit技术设计.md` # BR-DE-STATE-001 增终态复位句；变更记录。
- `docs/01_modules/DE/A-DE-M-D-01_DiffEdit功能需求描述.md` # REQ-DE-003 acceptance 补裁决即复位。
- `docs/01_modules/DE/A-DE-I-P-01_DiffEdit接口协议.md` # accept_draft_diff/reject_diff 装饰复位语义；接口注记。
- `docs/01_modules/ED/A-ED-M-S-01_编辑器状态机设计.md` # saved 只清脏态；装饰复位移入裁决节点。
- `docs/01_modules/ED/A-ED-M-T-01_编辑器技术设计.md` # ED-DECOR 与 BR-ED-STATE-002 收敛为终态即复位。
- `docs/01_modules/ED/A-ED-M-D-01_编辑器功能需求描述.md` # REQ-ED-005 acceptance 补装饰复位。
- `docs/00_core/A-CORE-C-T-01_三态模型.md` # BR-CORE-STATE-001 增 GreenReview 存续期约束。
- `docs/01_modules/SYS/A-SYS-C-T-02_前端交互架构与流程总图.md` # 流程图把复位从保存节点移到接受节点。
- `docs/40_validation/A-VAL-X-V-04_Agent1.0验证卡.md` # V-S1 系统观察改写。
- `docs/40_validation/A-VAL-X-V-02_核心编辑与DiffEdit保存验证.md` # 人工观察项补接受后绿标消失。
- `docs/00_core/A-CORE-C-R-01_ADUS.md` # governance:generate 重新生成。
- `.governance/issues/GREEN-REVIEW-LIFECYCLE-01.md` # 本 Issue Trace。
- `.governance/active_scope.json` # 新增独立 work package 与顶层 allowed_files。

scope:

- mode: explicit
- status: confirmed（2026-11-24 人类回复「确认」）

phase_gate:

- status: passed
- evidence: 规则/状态机/接口/验证文档已先行收敛，ADUS 已重新生成；本任务无新增 TERM/REQ，沿用既有 BR-CORE-STATE-001、BR-DE-STATE-001/002、BR-ED-STATE-002。

mapping_chain:

- status: complete
- evidence: BR-CORE-STATE-001 / BR-DE-STATE-001/002 / BR-ED-STATE-002 → DE-DIFF、ED-DECOR @GOV 块 → deRuntime/EditorExtensions 回归；REQ-DE-003、REQ-ED-005 acceptance 已同步。

test_impact:

- changed_files: 上述 20 个文件（含治理/文档）。
- direct_modules: AG, CORE, DE, DOC, ED, ENT, PRV, SYS, WS（选择器按共享文档与跨层模块扩展）。
- affected_modules: ACCT, AG, AST, CBT, CORE, DE, DOC, ED, ENT, KB, PRV, REF, SYS, TPL, WS。
- selection: frontend-full + `npx tsc --noEmit` + rust-full + governance-audit。

validation:

- `npm run governance:generate` # passed：505 @GOV 块、1456 测试用例。
- `npx tsc --noEmit` # passed（0 errors）。
- `npx vitest run src/services/deRuntime.test.ts src/components/ed/extensions/EditorExtensions.test.ts` # passed：2 files / 87 tests。
- `npx vitest run src/services/edRuntime.test.ts src/components/de/DiffReview.test.tsx src/components/ed/EditorCore.test.tsx` # passed：3 files / 116 tests。
- `npm run test:plan -- --files ...` # passed：选择 frontend-full / tsc / rust-full / governance-audit。
- `npm run test:related -- --files ...` # failed：在 `npm test` 阶段中断，尚未执行 tsc/cargo/audit；详见下方既有失败。
- `npm run governance:audit` # failed：既有 AG Route B 未标注文件（`src-tauri/src/ag/turn_core_adapter.rs`、`turn_loop_budget.rs`）与 4 条无 code block 规则（BR-DE-DATA-004 / BR-DOC-DATA-004 / BR-ED-DATA-011 / BR-WS-DATA-004）；均为工作区既有债务，本任务未触碰。
- `cargo test --manifest-path src-tauri/Cargo.toml` # failed：672 passed / 2 failed，均为 `ag::verification`（`development_scenarios_execute_real_core_and_release_isolated_state`、`isolated_preview_probe_uses_real_checkpoint_guards`）；`src-tauri/src/ag/verification.rs` 相对 HEAD 无修改，本任务无 Rust 逻辑变更。

stop_conditions:

- SC-04 VALIDATION_BLOCKED：选择器要求的 frontend-full、rust-full 与 governance:audit 被既有工作区/分支债务阻断，且这些文件与规则不在本 Scope allowed_files 内，不能在本任务内修复。

recovery:

- 人类确认下列既有失败为当前工作区基线，并接受「聚焦回归 + tsc + 本任务未触碰的 audit 债务」作为本 Scope 证据；或
- 授权独立任务修复 AG Route B 未标注文件/孤儿规则、测试计数与 `web_research.test.mjs` 的 vitest 误收集；或
- 扩展本 Scope 至上述治理修复。

既有失败证据（非本任务引入）：

1. `scripts/test_governance.test.mjs` inventory 断言 349 vs 345：差额 +4 来自工作区既有未提交测试 `EditorCore.test.tsx`（+2 `it`）与 `edRuntime.test.ts`（+2 `it`）；本任务测试改动净增 0。
2. `scripts/test_governance.test.mjs` turn_tool_loop 保留码 `078` 缺失：`src-tauri/src/ag/turn_tool_loop.rs` 相对 HEAD 无修改。
3. `cloud/dev-gateway/web_research.test.mjs` 无 vitest suite：该文件使用 `node:test`，属于既有 vitest 收集配置问题。
4. `governance:audit` 的 uncovered files / orphan rules：均不在本任务 changed_files 中，且本任务未新增/删除任何 RULE 或 @GOV 块。
5. `cargo test` 的 `ag::verification` 两个失败：`src-tauri/src/ag/verification.rs` 相对 HEAD 无修改，本任务未触碰 AG/Rust；`isolated_preview_probe...` 为前一个测试 panic 后的 PoisonError 连带失败。

unresolved_items:

- 真实 WKWebView 人工观察未执行：接受/拒绝/失效后绿标立即消失、正文保留、脏态与卡片"待保存"文字。
- 上述既有门禁失败等待人类裁决；未擅自修改测试期望或无关 AG 代码。
- `cargo test` 的 2 个 `ag::verification` 失败为既有 AG 分支债务；未在本 Scope 内修复。
- `scripts/test_governance.test.mjs` 未更新：本次没有改变 ED/DE 的测试用例数量，349 vs 345 属既有工作区变更。

