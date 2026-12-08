---
文档编号：EMB-SCREEN-CAPTURE-02
文档状态：A
负责模块：AG
文档职责：截屏链路真机体验增强（解除前端视觉门禁、隐藏自身窗口截屏、轻量 Canvas 标注器）
上游约束：ADU.md（§4.4、§6）、ADP.md（§3.1）、BR-AG-DATA-020、BR-REF-DATA-005、A-SYS-I-P-02 §3
直接承接：src/components/ag/Composer.tsx、src/components/ag/ScreenCaptureAnnotatorDialog.tsx、src-tauri/src/ag/screen_capture.rs、src/store/modelStore.ts
使用边界：不新增 Cargo 依赖、不新增裸 #[tauri::command]、不改 UI 组 Dialog 基座
变更要求：完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：EMB-SCREEN-CAPTURE-02

## 1. 用户可见症状
1. 选了未标注视觉的模型时，带图消息被前端直接禁发，用户无法把截图交给后端可用管线处理。
2. 截屏会把 Binder 自身窗口一起拍进去，无法只截外部应用。
3. 截完只能原样发送，无法圈重点/画箭头，需要外部工具二次编辑。

## 2. 入口点
`Composer.tsx` 发送门控与 `+` 菜单、`ag.capture_screen` 路由、附件缩略图「标注」入口。

## 3. 相关规则
`BR-AG-DATA-020`（附件装配）、`BR-REF-DATA-005`（附件句柄边界）、`BR-SYS-VERIFY-002`（视觉客观性）。

## 4. 相关链路
`IPC-CALL` → `AG-TURN` → `REF-INJECT`。

## 5. 生产者块
- `[BR-REF-DATA-005-EFFECT-REF-REF-INJECT-003]` `src/services/referencePayloadAttachments.ts`（boundary 已含 `IPC-ag_capture_screen`）
- 新增标注器为纯展示/交互组件，由既有 AG UI 块覆盖。

## 6. 消费者块
`src/components/ag/Composer.tsx`、`ag/turn` 首轮装配。

## 7. 路径上的空规则块
无新增 `rules: []` 块。

## 8. boundary 假设
- 移除前端视觉门禁后，附件仍只经暂存句柄进入首轮装配，`X-FORBID-001/013`（明文密钥）与工作区守界不变。
- 标注器导出为 PNG File → 复用 `ag_stage_attachment`，不新增写盘路径。

## 9. 运行时假设
- 隐藏主窗口后必须由 RAII 守卫 `show()+set_focus()` 恢复；截屏在独立线程执行，避免阻塞 Tauri 主线程。
- 标注器画布按原图自然像素建立，指针坐标按 `canvas.width / rect.width` 换算。

## 10. 疑似不变量破坏
- `direct_tauri_commands_match_reviewed_sys_allowlist` / `dispatch_registry_and_route_table_are_bijective` 必须保持绿：仅扩展参数，命令与路由集合不变。
- 移除门禁不得影响发送按钮的其它门控（`sending`、`blockedByDecision`）。

## 11. 验证计划
`cargo check --lib`、`cargo test --lib -- screen_capture ag::attachments ipc::system_tests`、
`npx tsc --noEmit`、`npm run check:colors`、`npx vitest run AgentUI`、`npm run test:governance`。

## 文件范围控制
见 `.governance/scopes/EMB-SCREEN-CAPTURE-02.json`。

## 变更记录
| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-08 | v1.0 | 初版（真机体验三项增强） |
