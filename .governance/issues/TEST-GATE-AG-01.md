# Issue Trace: TEST-GATE-AG-01

- **Task ID**: `TEST-GATE-AG-01`
- **Owner**: AG（错误码项联席 ENT 确认）
- **Task Type**: `CODE_CHANGE`
- **Governance Phase**: `IMPLEMENTATION`
- **Decision Basis**: 2026-12-09 人类派单「任务单 3：TEST-GATE-AG-01（对应 W-91 后半段 + W-92 + W-93 AG 部分）」；同日批准 L1 常驻工具数 28→35 并预留拓展空间，追认 `src-tauri/resources/prompts/*.md` 与 `src-tauri/src/ipc/mod.rs` 纳入本单。
- **状态**: 执行完成（NFR-1/NFR-2b 阈值已获人类批准），`confirmation: YES`。

## 1. 目标

1. `sm_broadcast.rs` 同步 `exec_ui_capture_visual` 第 5 参（bool → `&VisionAdmission`）。
2. 24 条事件流测试按 D1 升级：关键事件有序子集 + `session_context_budget` 独立契约单测。
3. 2 条 Prompt 护栏按 D2 修复（`PACK_CRAFT_VISUAL_WORKBENCH` ≤280 tok；`CRAFT_MINDSET_HTML` 恢复 `data-binder-editable`）。
4. 错误码契约对齐（`AG_GW_HTTP_500` vs `ENT_GATE_HTTP_ERROR`）。
5. 前端模型目录版本断言 8→9。

## 2. 落地内容

### 2.1 集成测试编译

- `sm_broadcast.rs` 两处调用改为 `&binder_lib::ag::vision_observer::VisionAdmission::Native` / `::None`；集成测试恢复编译。

### 2.2 事件流断言（D1）

- 共享断言点（`turn_runtime.rs` 单处，24 用例复用）与 `verification.rs` 一处改为「剔除 `session_context_budget` 后关键事件有序全等」，并断言 live 最多一条预算事件、replay 明确排除该加法事件。
- 新增独立契约单测 `session_context_budget_event_is_additive_with_stable_contract`：kind、camelCase 字段、非终态、反序列化闭环。

### 2.3 Prompt 护栏（D2）

- `craft_visual_workbench.md`：842→232 tok（≤280），保留全部 23 个契约针与「2 轮收敛 / 空 issues 假绿禁令」。
- `format/html.md`：恢复 `data-binder-editable` / `data-binder-component` 与「HTML 语义建档工艺心智」，317 tok（≤400）。
- 级联修复：`format/markdown.md` 371→249（≤250）、`format/pptx.md` 328→300（≤300）。
- 说明：工具说明未发现迁入 Tool Schema 的痕迹，本次为压缩冗余表述而非删除协议契约。

### 2.4 错误码契约

- 以 ENT 网关实际产物为准：`Http(500)`→`AG_GW_HTTP_500`；`Http(429/400)` 实测经门禁重试后为 `AG_GATE_DENIED`；`AuthTimeout`→`ENT_GATE_TIMEOUT`、`AuthHttp`→`ENT_AUTH_UNREACHABLE`，测试按实测对齐并注明语义。
- `ipc/mod.rs`：`AG_GW_HTTP_400/404/429/5xx` 归入传输类（category=unknown），避免 `observed_at=gate` 落回 `authorization` 误判。

### 2.5 NFR 工具预算

- 人类批准 `L1_SLIM_TOOL_BUDGET` 28→35（实测 slim=35），本单落为 **40**（35 + 5 个拓展位）。
- 人类批准 NFR-2b Token 上限 6500→**10000**（实测 slim_tok=9489，含拓展位）与 NFR-1 P99 5ms→**8ms**（调试构建/负载敏感）。

### 2.6 前端目录版本

- `binder.ag.models.rev` 断言→`"9"`；陈旧 vision 缓存用例改用目录真值为 unsupported 的 `deepseek-v4-pro`（`deepseek-flash` 自 EMB-SCREEN-CAPTURE-02 起已支持视觉）。

## 3. 验证（实跑）

| 命令 | 结果 |
|---|---|
| `cargo test --lib -- ag::` | **534 passed / 0 failed** |
| `cargo test --lib -- ipc::` | **30 passed / 0 failed** |
| prompt 相关（prompt_packs/prompts/prompt_runtime） | **36 passed / 0 failed** |
| `npx vitest run src/services/referencePayload.test.ts` | **16 passed** |
| `cargo test --test sm_broadcast` | **7 passed / 0 failed**（含 NFR-1/NFR-2 全绿） |

## 4. 未决与风险

1. ~~NFR-2b~~：已获批准 6500→10000，`sm_broadcast` 7/7 全绿。
2. ~~NFR-1~~：已获批准 5ms→8ms；本机实测 5.1–7.6ms，8ms 内稳定。
3. **ENT 错误码命名**：`ENT_GATE_HTTP_ERROR` 无生产端生产者，最终权威命名待 ENT 确认；本单只对齐现实产物，不静默改生产契约。
4. **并行 Scope**：本单登记为 `TEST-GATE-ED-DOCX-01` 的并行 Scope；ED 在飞文件与 `src-tauri/src/doc/pptx_session/mod.rs` 等无认领脏文件不由本单代签。
