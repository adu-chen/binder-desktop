# ED-HTML-1-1B-INSPECT-PROBE-01 · 静态 HTML 默认可编辑与真实探针自愈

状态：A。承接人类 2026-12-07 启动指令单 2（P0-1 / P0-5），消费 `SYS-HTML-1-1-FOUNDATION-01` 已就绪契约：`openHtmlPreview(relPath, previewHtml, { probeHash })` → `inspectMode`；`binder-preview://localhost/{id}/{rel_path}`；`DEFAULT_UI_BRIDGE_TIMEOUT_MS=12s`。

## Issue Trace（ADU §6.2 十一项）

1. **用户可见症状**
   - 不含 `<script>` 的普通 HTML 没有「信任运行」入口 → 不注入探针 → 画布点选/悬停/双击全部失效，只能源码编辑或 ≤8 个快捷点选。
   - 中文/日文输入法回车确认候选词时被当作“提交”，写入半成品文本。
   - `html_edit` 的 `runtimeCheck` 只检查缺 `</html>`，JS 报错/断图/横向溢出/重叠一律假绿，`needsSelfHeal` 永不触发。
   - 父窗口 `message` 监听不校验 `event.source`，任一 iframe 可伪造提交消息。

2. **入口点**
   `src/htmlUde/inspectorRuntime.ts`（探针注入/消息校验/报告）；`src/components/ed/HtmlCanvasEditor.tsx`（预览会话/消息监听/提交）；`src/services/edHtmlUdeBridge.ts`（`html_inspect`/`html_edit` 诊断）。

3. **相关规则**
   `BR-ED-DATA-010`、`BR-PRV-DATA-004`（零信任外部 HTML）、`BR-AG-DATA-018`、`BR-AG-STATE-006`。

4. **相关链路**
   `ED-EDIT`、`PRV-VIEW`、`AG-TOOL`。

5. **生产者块**
   `BR-ED-DATA-010-DATA-ED-ED-EDIT-167`（探针注入）、`BR-PRV-DATA-004-DATA-ED-ED-EDIT-167`。

6. **消费者块**
   `BR-ED-DATA-010-EFFECT-ED-ED-EDIT-170`（画布宿主）、`BR-PRV-DATA-004-EFFECT-ED-ED-EDIT-170`、`BR-AG-DATA-018`（Rust 诊断映射）。

7. **空规则块**
   无。

8. **boundary 假设**
   - 探针脚本为编辑器编译期常量；`getHtmlInspectorProbeHash()` 从常量计算 SHA-256，绝不从文档提取。
   - `inspect` 层 CSP 仅放行该探针哈希；文档 `<script>` 与 `.js/.mjs` 仍 100% 阻断（由 SYS 路由保证）。
   - iframe 在 `inspectMode ∈ {inspect, run}` 时启用 `sandbox="allow-scripts"`，**绝不加 `allow-same-origin`**。

9. **运行时假设**
   - 预览就绪后自动 `run_probe`；每次源码提交清空 `lastProbeReport` 并请求新报告。
   - `HtmlProbeReportV2` 与 `sourceHash` 绑定；哈希不匹配即视为陈旧，不参与 `needsSelfHeal`。

10. **疑似不变量破坏**
    - 无。`HtmlRuntimeProbeReport` 保持向后兼容，新字段附加；旧 `scriptErrors/horizontalOverflow` 诊断映射保留。

11. **验证计划**
    - `npx tsc --noEmit`
    - `npx vitest run src/services/edRuntime.test.ts src/components/ed/EditorCore.test.tsx -t "HTML"`
    - `cargo test --manifest-path src-tauri/Cargo.toml --lib -- ag::html_ude_tools`
    - `npm run test:governance`

## Scope Lock

```yaml
task_type: CODE_CHANGE
allowed_files:
  - src/htmlUde/inspectorRuntime.ts
  - src/components/ed/HtmlCanvasEditor.tsx
  - src/components/ed/html/HtmlRibbon.tsx
  - src/services/edHtmlUdeBridge.ts
  - src-tauri/src/ag/html_ude_tools.rs
  - src/services/edRuntime.test.ts
  - src/components/ed/EditorCore.test.tsx
  - .governance/issues/ED-HTML-1-1B-INSPECT-PROBE-01.md
  - .governance/scopes/ED-HTML-1-1B-INSPECT-PROBE-01.json
  - .governance/active_scope.json
forbidden_files:
  - src/shell/Workbench.tsx
  - src/services/deService.ts
  - src/services/edService.ts
  - src/services/prvService.ts
  - src-tauri/src/prv/routes.rs
  - src-tauri/src/ipc/ui_bridge.rs
  - AGENTS.md / ADU.md / ADP.md
confirmation: YES
scope_reason: 静态态默认可编辑 + 真实探针自检（P0-1/P0-5）。
```

## Validation Commands

- `npx tsc --noEmit`
- `npx vitest run src/components/ed/EditorCore.test.tsx -t "HTML"`
- `cargo test --manifest-path src-tauri/Cargo.toml --lib -- ag::html_ude_tools`
- `npm run test:governance`

## Task Runtime Report

- **task_id**: `ED-HTML-1-1B-INSPECT-PROBE-01`
- **status**: `IMPLEMENTED（待审阅）`。静态 HTML 默认 inspect 可编辑、IME 守卫、源校验、ProbeReportV2 与 needsSelfHeal 接线均已实跑通过；仅 `test:governance` 基线待 SYS。
- **changed_files**:
  - `src/htmlUde/inspectorRuntime.ts`（探针常量 + SHA-256、文本节点精准编辑、IME 守卫、ProbeReportV2、消息解析）
  - `src/components/ed/HtmlCanvasEditor.tsx`（默认探针注入、probeHash 传递、sandbox 判定、源校验、报告失效/重取、静态横幅）
  - `src/components/ed/html/HtmlRibbon.tsx`（体检徽章展示断图/重叠计数）
  - `src/services/edHtmlUdeBridge.ts`（runtime_probe、新鲜度判定、诊断映射）
  - `src-tauri/src/ag/html_ude_tools.rs`（runtime_probe 枚举、V2 诊断映射、提示词/描述）
  - `src/services/edRuntime.test.ts` / `src/components/ed/EditorCore.test.tsx`（+3 用例）
- **validation**:
  - `npx tsc --noEmit`：通过。
  - 探针哈希：`getHtmlInspectorProbeHash()` 与 WebCrypto SHA-256 逐字节一致（新增用例）。
  - `npx vitest run src/components/ed/EditorCore.test.tsx -t "HTML"`：通过 13/13（含静态态 sandbox=`allow-scripts`、probeHash 随会话下发、textNodeIndex 精准提交、伪源消息丢弃、报告 sourceHash 绑定）。
  - `npx vitest run src/services/edRuntime.test.ts -t "HTML"`：通过 20/20。
  - `cargo test ... ag::html_ude_tools`：通过 2/2。
- **unresolved_items**:
  - `html_edit` 的 runtimeCheck 为「编辑后结构体检 + deferred 标记」：真实运行态诊断必须等画布应用提案后由下一帧探针回传，再经 `html_inspect(mode="runtime_probe")` 读取；同步阻塞等待探针会跨 UI 回合，未实现。`needsSelfHeal` 在该路径只对截断/解析错误为 true。
  - `ui_capture_visual`/`ui_audit_layout` 穿透 iframe 不在本单 allowed_files（SYS/跨模块冻结项）。
  - ProbeReportV2 的空态/重叠阈值为启发式（重叠 ≥35%、正文 <20 字符），需真机调参。
  - 未在真实 Tauri WKWebView 下验证 CSP `script-src 'sha256-<probeHash>'` 命中（需 SYS 路由 + 真机）。
