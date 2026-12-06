---
文档编号：AG-OPT-M3-01
文档状态：A
负责模块：KB, AST, AG, SYS
文档职责：M3（WP3.1 本地 SQLite FTS5 双语知识库检索升级 + WP3.2 三源透明可控记忆装配：.binder/rules.md + ast::supply + DiffCard 裁决品味回流）修改前溯源（Issue Trace）
关联基线：evals/binder-eval-32/reports/m2-v2-t1.md（overall=95.66/100；现状实证：kb/retrieve.rs 仍为全表读入内存做 to_lowercase().contains(&q) 导致 E21 需 5–8 轮拆词重试；ast::supply 在 ag/ 主链 0 调用导致 E22 种子记忆从未注入 Prompt）
---

# Issue Trace — AG-OPT-M3-01（Agent 优化 M3：本地 KB FTS5 与三源透明可控记忆）

## 1. 用户可见症状
1. **本地知识库检索召回极脆弱（口语/多词即漏检）**：`src-tauri/src/kb/retrieve.rs` 将当前 workspace 全部 `knowledge_entries` 扫入内存后仅做整串 `content.to_lowercase().contains(&q)`；一旦用户输入口语化或多词查询（如 `E21` 的“星河网关 并发 尾延迟 国密”），单次 `kb_search` 必然零命中，迫使模型反复试探 5–8 轮才能偶然撞中。
2. **既有记忆供给与用户显式规范未接入主回合**：
   - 工作区根目录尚未支持用户直接可读可编的 `.binder/rules.md` 规范文件自动注入；
   - 已写完完整单测的 `src-tauri/src/ast/supply.rs::supply(conn, workspace_id)` 在 `ag/` 回合组装主链中为 **0 调用**，导致工作区记忆（如 `E22` 风格禁令与人称偏好）完全未注入；
   - 用户在当前会话刚裁决过（拒绝/接受）的 `DiffCard` 品味偏好未轻量化回流给下一轮，Agent 无法在同一会话中越改越贴近用户手感。

## 2. 入口点
- **WP3.1（本地 SQLite FTS5 双语升级）**：
  - `src-tauri/src/db/mod.rs`（新增 Migration v26：创建 `knowledge_entries_fts` FTS5 虚拟表，`tokenize = 'unicode61 remove_diacritics 2'`）
  - `src-tauri/src/kb/store.rs`（纯 Rust 零外部依赖双语轻分词器：英文/数字按词边界 + 连续 CJK 2-gram/3-gram；`ingest` 与 `delete_entry` 在 SQLite `SAVEPOINT` 事务内原子同步写删 `knowledge_entries` 与 `knowledge_entries_fts`）
  - `src-tauri/src/kb/retrieve.rs`（旧库惰性回填 FTS5 索引 + 主路径 FTS5 `MATCH` + `bm25(knowledge_entries_fts)` 排序 + 零命中时降级为拆词重叠子串打分；严守 workspace 隔离与删除即不召回；发射 `kbMode`/`kbHitCount`/`kbTopScoreBps` 脱敏遥测）
- **WP3.2（三源透明可控记忆装配，≤ 800 tokens，`DATA-ONLY` 围栏）**：
  - 新增 `src-tauri/src/ag/memory_assembly.rs`（按硬预算优先级装配三源：1. `.binder/rules.md` ≤ 400 tok、2. `ast::supply(conn, workspace_id)` ≤ 250 tok、3. `AgentContextFactsV2.adjudication_feedback` ≤ 150 tok，全空时零注入，严格 `fence_data_only` 围栏，发射 `memoryRulesTokens`/`memoryAstTokens`/`memoryDiffFeedbackTokens` 脱敏遥测）
  - `src-tauri/src/ag/mod.rs` & `src-tauri/src/ag/turn_prompt.rs`（在 L3 `user` 层注入 `workspace_memory`，0% 击穿 L0 System 与 L1 Tools KV-Cache）
  - `src-tauri/src/types/mod.rs`（在 `AgentContextFactsV2` 新增向后兼容可选字段 `adjudication_feedback: Vec<AgentDiffFeedbackFactV2>`）
  - `src/services/agContextCollector.ts` & `src/services/agRuntime.test.ts`（采集本会话最近 3 条已裁决 `accepted`/`rejected` DiffCard 精简摘要并补充前端单测）
  - `src-tauri/src/ag/action_providers/mod.rs`（新增显式受控动作 `ast.save_preference` / `ast.revoke_memory`，仅响应用户明确指令写入/撤销，绝不静默自动抽取）

## 3. 相关规则
- `BR-KB-DATA-001`（知识库 workspace 隔离、必须有 `source_ref`、AI 不静默建库、删除即生效）
- `BR-KB-DATA-002`（检索召回全程纯本地无云端上行、仅当前 workspace 存续条目、删除即不召回、无匹配返回空集）
- `BR-AST-DATA-002`（记忆供给仅 active 条目、workspace 隔离、按 `preference/style > other > session_context` 排序、空集不注入噪声）
- `BR-AST-STATE-001`（受控记忆写入需类型可判定且来源可溯、撤销不可复活）
- `BR-AG-DATA-001` / `BR-AG-DATA-002` / `BR-AG-DATA-005`（数据隔离 `DATA-ONLY` 围栏、四层组装预算、不破坏 L0/L1 前缀缓存）
- `BR-AG-DATA-008` / `BR-SYS-DATA-008`（`AgentContextFactsV2` 加法向后兼容与硬事实边界）
- `BR-SYS-PERSIST-001`（SQLite 迁移版本单调递增且保留既有数据）
- `BR-AG-OBS-002` / `BR-AG-OBS-003`（脱敏标量遥测，复用 `turn_events.rs` 已预注册白名单键）
- `X-FORBID-004`（`.binder/rules.md` 读取必须经 `workspace::resolve_in_workspace` 防路径与符号链接逃逸）

## 4. 相关链路
- `KB-RETRIEVE`、`AST-MEMORY`、`DATA-MIGRATE`、`AG-TURN`

## 5. 生产者块
- `[BR-SYS-PERSIST-001-EFFECT-SYS-DATA-MIGRATE-001]` `src-tauri/src/db/mod.rs`
- `[BR-KB-DATA-001-EFFECT-KB-KB-RETRIEVE-001/002]` `src-tauri/src/kb/store.rs`
- `[BR-KB-DATA-002-QUERY-KB-KB-RETRIEVE-001]` `src-tauri/src/kb/retrieve.rs`
- `[BR-AST-DATA-002-QUERY-AST-AST-MEMORY-001]` `src-tauri/src/ast/supply.rs`（只读复用，不改其边界）
- `[BR-AG-DATA-008-DATA-AG-AG-TURN-054]` `src/services/agContextCollector.ts`
- 新增受治理模块：`src-tauri/src/ag/memory_assembly.rs`（按 ADU §4 标注 `@GOV`）

## 6. 消费者块
- `[BR-AG-DATA-002-DATA-AG-AG-TURN-031]` `src-tauri/src/ag/turn_prompt.rs::prepare_turn_prompt`
- `src-tauri/src/ag/local_assets_tools.rs::exec_kb_search`（直接消费升级后的 `kb::retrieve::retrieve`，零接口破坏）
- `AG-OBS` `dev_log` / `audit_metadata`（消费既有白名单键 `kbMode`/`kbHitCount`/`kbTopScoreBps`/`memoryRulesTokens`/`memoryAstTokens`/`memoryDiffFeedbackTokens`）

## 7. 路径上的空规则块
- `src-tauri/src/ag/mod.rs`（`@GOV-EXEMPT` 模块声明）
- `docs/00_core/A-CORE-C-R-01_ADUS.md`（由 `npm run governance:generate` 自动刷新）

## 8. boundary 假设
- **纯本地零上行（`BR-KB-DATA-002`）**：FTS5 使用 `rusqlite = { version = "0.32", features = ["bundled"] }` 内置 SQLite FTS5 与纯 Rust CJK 2/3-gram 分词，零网络调用、零外部模型依赖。
- **删除即不召回（`BR-KB-DATA-001/002`）**：`ingest` 与 `delete_entry` 事务内同步维护 `knowledge_entries_fts`，且查询 `INNER JOIN knowledge_entries` 双重保证已删除条目绝不可能悬空召回。
- **三源记忆安全隔离（`BR-AG-DATA-005` / `X-FORBID-004`）**：三源内容合并封装于 `DATA-ONLY` 围栏且硬封顶 ≤ 800 tokens，绝不赋予工具权限或覆盖系统红线；`.binder/rules.md` 强制经 `workspace::resolve_in_workspace` 校验边界；三源皆空时零注入，不影响现有无记忆回合。

## 9. 运行时假设
- 既有 v25 及以下本地工作区数据库在启动 `db::migrate` 时平滑升级至 v26 并创建 `knowledge_entries_fts`；首次对该 workspace 执行 `kb::retrieve` 时若发现有未建索引的存量条目，自动在本地回填进 `knowledge_entries_fts`。
- `AgentContextFactsV2.adjudication_feedback` 为 `#[serde(default)]` 加法可选字段，老版本前端或 T1 无头评测未传该字段时自动默认为空数组，100% 向后兼容。
- 仅当用户主动明确要求记住/撤销写作偏好时才可经 `ast.save_preference` / `ast.revoke_memory` 操作，不进行任何静默后台偏好抽取。

## 10. 疑似不变量破坏
- **风险 1（FTS5 查询语法注入/崩溃）**：用户输入含 `"`、`*`、`:`、`-`、`OR`、`NEAR`、`()` 等 FTS5 操作符时直接拼入 `MATCH` 会报 SQL 错误。**对策**：先经双语分词器提取安全词元并用双引号转义后以 `OR` 连接，并加异常降级至子串重叠匹配。
- **风险 2（CJK 2-gram 过度宽松导致无关噪声召回）**：若一条长条目偶然命中单个高频单字或无意义 2-gram，可能违反“无匹配返回空集”。**对策**：对多词查询要求最低命中覆盖率阈值（且优先短语/高频词元），完全无关词（如 `无关词xyz`）100% 返回空集。
- **风险 3（记忆注入撑爆短上下文或污染现有单测）**：**对策**：三源全空时零注入；每源独立硬上限（400 / 250 / 150）且总硬上限 ≤ 800 tokens，纳入既有 `prepare_turn_prompt` 总预算计量。

## 11. 验证计划
1. **自动化单测与集成测试**：
   - `db::tests`：v25 → v26 迁移升级、旧库数据保留、`knowledge_entries_fts` 存在性验证。
   - `kb::store` & `kb::retrieve` 单测：中英双语口语化/多词拆分 FTS5 BM25 命中排序、旧库存量回填、特殊字符防 FTS5 语法注入、跨 workspace 严格隔离、物理删除即刻不可召回、无匹配返回空集。
   - `ag::memory_assembly` 单测：`.binder/rules.md` 读取与 400 tok 截断 + 越界符号链接拒绝、`ast::supply` 250 tok 优先级装配（revoked 不注入）、`adjudication_feedback` 150 tok 截断、三源合并 ≤ 800 tok + `DATA-ONLY` 围栏、全空零注入。
   - 前端 `vitest run src/services/agRuntime.test.ts`：`collectAgentContextV2` 采集最近 3 条已裁决 `accepted`/`rejected` DiffCard 摘要且忽略 `pending`/其他会话卡片。
   - 完整执行 `cargo test --manifest-path src-tauri/Cargo.toml --lib`、`cargo test --manifest-path src-tauri/Cargo.toml --test sm_broadcast`、`npm run governance:generate`、`npm run test:plan`、`npm run governance:audit`。
2. **Eval 量化回归对比（M2 v2 → M3 v3）**：
   - 重点验证 `E21`（KB 口语/近义词检索：轮次由 8 轮显著下降至 ≤ 3 轮，一次命中）与 `E22`（`ast::supply` 记忆偏好真实注入 Prompt，零违规遵守禁叹号/禁“突然”/固定人称，且高分稳定），再跑 21 题全量 `m3-v3-t1` 确认整体无退化。
3. **文件范围结论（Scope Lock 输入）**：见 `.governance/scopes/AG-OPT-M3-01.json`。
