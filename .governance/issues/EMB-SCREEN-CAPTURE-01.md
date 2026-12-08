---
文档编号：EMB-SCREEN-CAPTURE-01
文档状态：A
负责模块：AG
文档职责：Agent 输入框 `+` 菜单新增系统截屏（框选/窗口/全屏），复用既有图片暂存与视觉管线
上游约束：ADU.md（§4.4、§6）、ADP.md（§3.1）、A-SYS-I-P-02 §3（统一 dispatch 信封）、BR-SYS-DATA-011 / BR-REF-DATA-005 / BR-AG-DATA-020
直接承接：src-tauri/src/ag/screen_capture.rs、src/services/referencePayloadAttachments.ts、src/components/ag/Composer.tsx
使用边界：不新增 Cargo 依赖、不新增裸 #[tauri::command]、不另造图片附件协议
变更要求：完成后保留文档状态为 A（ADU §6.3）
---

# Issue Trace：EMB-SCREEN-CAPTURE-01

## 1. 用户可见症状
Agent 输入框 `+` 只能导入本地文件，无法直接截取屏幕内容提问，用户需先外部截图再粘贴，多一步且易丢素材。

## 2. 入口点
`Composer.tsx` 的 `+` 按钮（原 `onClick` 直接触发 `fileInputRef`）→ 新增菜单 → `ag.capture_screen` → `attachments` 暂存管道。

## 3. 相关规则
`BR-AG-DATA-020`（附件暂存与首轮装配）、`BR-REF-DATA-005`（附件句柄与 IPC 边界）、`X-FORBID-004`（工作区守界）、`BR-SYS-DATA-003`（统一 dispatch 信封）。

## 4. 相关链路
`IPC-CALL` → `AG-TURN` → `REF-INJECT`。

## 5. 生产者块
- `[BR-REF-DATA-005-EFFECT-REF-REF-INJECT-003]` `src/services/referencePayloadAttachments.ts`（boundary 追加 `IPC-ag_capture_screen`）
- 新增 `src-tauri/src/ag/screen_capture.rs`：由 `IPC-CALL` 既有 dispatch API 块承载，不新增独立标注块。

## 6. 消费者块
`src/components/ag/Composer.tsx`（附件托盘）、`ag/turn` 首轮装配（复用既有 `build_user_attachment_content`）。

## 7. 路径上的空规则块
无新增 `rules: []` 块。

## 8. boundary 假设
- `does_not=storeRawBase64InLocalStorageOrWriteIntoWorkspace` 仍成立：截屏产物只进工作区外私有会话暂存仓。
- 临时文件 `read_and_cleanup` 无条件删除，零磁盘残留。

## 9. 运行时假设
- `/usr/sbin/screencapture` 为系统自带，零新增依赖；`dispatch` 为 `#[tauri::command(async)]`，阻塞式截屏不冻结 UI 主线程。
- 非 macOS 编译期返回 `SYS_SCREEN_CAPTURE_UNSUPPORTED`。

## 10. 疑似不变量破坏
- 必须保持 `direct_tauri_commands_match_reviewed_sys_allowlist` 与 `dispatch_registry_and_route_table_are_bijective` 双绿：本次只加 `reg.register("ag.capture_screen")` + 一条 match 分支，未新增裸命令。
- 导入文件行为不得回归：菜单第一项原样调用 `fileInputRef.current?.click()`。

## 11. 验证计划
`cargo check --lib`、`cargo test --lib -- screen_capture ag::attachments ipc::system_tests`、
`npx tsc --noEmit`、`npm run check:colors`、`npx vitest run AgentUI`、`npm run test:governance`。

## 文件范围控制
见 `.governance/scopes/EMB-SCREEN-CAPTURE-01.json`。

## 变更记录
| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-12-08 | v1.0 | 初版（EMB 收尾单：系统截屏输入） |
