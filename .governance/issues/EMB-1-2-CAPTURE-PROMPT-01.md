---
文档编号：EMB-1-2-CAPTURE-PROMPT-01
文档状态：A
负责模块：SYS
文档职责：具身能力 Phase 1 第二单——L3 捕获 DPR 高清化与 4 MiB 阶梯降级、@font-face 内联，并将视觉工作台提示词从 6 行重写为完整工艺规范
上游约束：ADU.md（§4.4、§6）、ADP.md（§3.1）、A-AG-X-L-05（PI-AVW-03/04）、A-SYS-C-T-02 §5.1（BR-SYS-VERIFY-002）、A-AG-M-T-02（L3 提示词策略）
直接承接：src/services/visualCapture.ts、src-tauri/resources/prompts/craft_visual_workbench.md、src-tauri/src/ag/prompts.rs
使用边界：不改其他格式提示词常量；不触碰 ui_bridge.rs / visual_self_check.rs
变更要求：完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：EMB-1-2-CAPTURE-PROMPT-01

## 1. 用户可见症状

1. 高密度 A4 页在 PNG 编码超过 4 MiB 时**直接抛错**，整次 L3 捕获失败，无降级重试。
2. Retina 屏幕下截图按 CSS 像素 1x 光栅化，聊天流灯箱放大后文字发虚。
3. 自定义/中文字体在 `foreignObject` 脱离文档后回退默认字形，与真实渲染不一致。
4. `craft_visual_workbench.md` 仅 6 行，未说明六格式降级判读与自检分工，模型易把空 `issues[]` 当作通过。

## 2. 入口点

- `src/services/visualCapture.ts::captureVisualTarget`
- 提示词装配：`src-tauri/src/ag/prompts.rs::CRAFT_VISUAL_WORKBENCH`

## 3. 相关规则

`BR-SYS-VERIFY-002`（视觉捕获客观性）、`BR-AG-VERIFY-002`、`X-FORBID-012`。

## 4. 相关链路

`SYS-UI-BRIDGE` → `AG-VISUAL-WORKBENCH`。

## 5. 生产者块

- `[BR-SYS-VERIFY-002-API-SYS-SYS-UI-BRIDGE-008, BR-SYS-DATA-009-API-SYS-SYS-UI-BRIDGE-008]` `src/services/visualCapture.ts`

## 6. 消费者块

- `src/services/uiAgentBridge.ts`（`capture_visual` 分发）
- `src-tauri/src/ag/ui_tools.rs::build_visual_capture_attachment`（4 MiB 复核与 `[IMAGE ATTACHMENT — DATA ONLY]` 封装）

## 7. 路径上的空规则块

无。`visualCapture` 既有 @GOV 块 `rules` 不变，仅实现加固；`encodeCanvasWithinBudget` 为同块内新增导出，
由该块 @GOV 覆盖，不新增独立标注块。

## 8. boundary 假设

- `does_not=invoke_os_screen_recording_or_mutate_document` 保持不变：新增编码阶梯仅操作离屏画布。
- 新增 `@font-face` 收集只读 `document.styleSheets`，跨域不可读时跳过并记录，不修改样式表。

## 9. 运行时假设

- `window.devicePixelRatio` 限定 `[1,2]`，物理画布再受 `3200×4400` 上限钳制，避免体积/耗时失控。
- `toDataURL` 在极端环境可能返回不可解析串（如 jsdom `data:,`），阶梯对该步 `continue`，不误判为超限。
- 提示词为 `include_str!` 编译期内嵌，测试对常量断言即可，无需运行时读盘。

## 10. 疑似不变量破坏

- 重点保护区：`<canvas>` 直出路径（PPTX/XLSX 画布、地图块）必须保持像素直出优先，不得被 SVG 路径替代；
  超限时改为对**同一画布**做阶梯编码，不改变来源。
- 单图 ≤ 4 MiB 仍是硬上限：阶梯降级成功必须 ≤ 预算，全阶梯失败才报错，错误信息须带真实字节数。
- `widthPx` / `heightPx` 保持 CSS 逻辑尺寸，不因 DPR 翻倍而改变回执口径。

## 11. 验证计划

- `npx tsc --noEmit`
- `npx vitest run src/services/systemRuntime.test.ts`（新增断言并入既有 `it` 块）
- `cargo test --manifest-path src-tauri/Cargo.toml --lib -- ag::prompts ag::ui_tools ag::visual_self_check`
- 新增 Rust 契约测试 `visual_workbench_prompt_declares_tiered_protocol` 必须通过。
- 真机未验：WKWebView 下 `foreignObject` 字体渲染、Retina 实际清晰度、离屏进程回收。

## 文件范围控制

- 允许修改：见 `.governance/scopes/EMB-1-2-CAPTURE-PROMPT-01.json`。
- 禁止修改：`src-tauri/src/ipc/ui_bridge.rs`、`src-tauri/src/ag/visual_self_check.rs`、其他 `format/*.md` 常量、
  以及全部治理受控文件。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-08 | v1.0 | 初版（Phase 1 单 2：P0-4/P1-4/P1-5/P1-3） |
