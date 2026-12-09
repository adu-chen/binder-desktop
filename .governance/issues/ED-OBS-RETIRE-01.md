---
文档编号：ED-OBS-RETIRE-01
文档状态：A
负责模块：ED
文档职责：Issue Trace —— 退役 DOCX2 迁移期临时计时/压测脚手架（edTiming / edBench），清除生产热路径打点与 globalThis 入口
上游约束：ADU.md §6、ADP.md §3.1、A-ED-M-T-01
直接承接：2026-12-09 人类派单 ED-OBS-RETIRE-01
使用边界：只做删除与去引用，不改任何业务判断/控制流/状态机；不新增 BR-ED-OBS-001；不改历史文档与归档记录
变更要求：仅改 Scope allowed_files；不新增/修改 @GOV 规则集；基线计数由治理组合入后统一收口
---

# Issue Trace — ED-OBS-RETIRE-01

## 1. 用户可见症状

开发态计时/压测脚手架 `edTiming`、`edBench` 已无条件进入生产包；`globalThis.__bdocxTiming` / `__bdocxBench` 暴露可执行压测入口，生产热路径保留 `markTiming()` 打点。功能上无用户可见故障，但属于临时诊断代码泄漏到生产。

## 2. 入口点

- `src/components/ed/Editor.tsx`：`edTiming`/`edBench` import 与 12 处 `markTiming(...)`。
- `src/components/ed/extensions/BlockIdExtension.ts`：import 与 4 处 `markTiming(...)`。
- `src/services/edService.ts`：import 与 4 处 `markTiming(...)`。
- 删除源：`src/services/edTiming.ts`、`src/services/edBench.ts`（后者在 globalThis 暴露 `__bdocxBench`）。

## 3. 相关规则

- `BR-ED-DATA-001`（blockId 稳定；BlockId 回填逻辑不因删打点改变）
- `BR-ED-DATA-003`（分页纯呈现、不产生脏态；删打点不改变分页逻辑）
- `BR-ED-STATE-003`（保存冲突/脏态；删打点不改变保存语义）
- 不新增 `BR-ED-OBS-001`；无 RULE_MISSING。

## 4. 相关链路

`ED-EDIT`（装载/分页/保存/BlockId 回填）。

## 5. 生产者块

- `BR-ED-DATA-001-DATA-ED-ED-EDIT-001` 位于 `BlockIdExtension.ts`。
- `BR-ED-STATE-003` / `BR-ED-DATA-010` 保存块位于 `edService.ts` 与 `Editor.tsx`。
- `BR-ED-DATA-003-EFFECT-ED-ED-EDIT-005` 位于 `Pagination.ts`（只读关联，不改）。

## 6. 消费者块

- 无业务消费者；`edTiming` 的 `timingSnapshot` 与 `edBench.runLoadBench` 仅为控制台诊断。
- 文档历史提及（`A-ED-X-R-04/05`、历史 Issue）为迁移实录，原样保留、不参与代码引用。

## 7. 路径上的空规则块

- `edTiming` / `edBench` 无 `@GOV` 块（临时脚手架，非业务可执行块）。
- 本次不新增 `rules: []`；无需 triage。

## 8. boundary 假设

- 被修改块的 boundary 均不包含计时/bench 输出；删除不改变 `in/out/effect` 语义 → 成立。
- `BlockIdExtension` 的 `appendTransaction` 仍返回同一 `tr` / `null`，仅去掉计时副作用 → 成立。

## 9. 运行时假设

- `globalThis.__bdocxTiming` / `__bdocxBench` 无生产/测试调用方（`src/` 扫描为 0）→ 成立。
- 构建产物不再包含相关字符串；`docs/` 与 `.governance/issues/` 历史提及不受影响。
- 不新增依赖、不改构建配置。

## 10. 疑似不变量破坏

- 若误删 `if (fixes.every(...)) return null;` 的 `return null;` 会破坏 BlockId 回填短路 → 本单保留 `return null;`，仅去掉计时。
- 若删除 import 后残留调用 → tsc/build 失败门禁拦截。
- 若 `edBench` 的 `openDocument` import 被误当作业务链保留 → 整文件删除，避免残留。

## 11. 验证计划

- `git grep -n -E 'edTiming|edBench|markTiming|__bdocxTiming|__bdocxBench|runLoadBench|timingSnapshot|resetTiming' -- src/` 必须 0 命中。
- `npx tsc --noEmit` 0 错误；`npm run build` 成功且 `dist/` 无 `__bdocxTiming`/`__bdocxBench`。
- `npm run test:governance` 通过且 findings 0；运行 `EditorCore` / `EditorExtensions`（BlockId）/ `edRuntime`（edService）相关测试。
- 不改历史文档与归档 Issue；不改测试与基线计数。
