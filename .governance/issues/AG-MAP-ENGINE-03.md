# Issue Trace · AG-MAP-ENGINE-03 — M3：HTML 离线交互地图

| 项 | 内容 |
|---|---|
| 状态 | READY（自动化通过；真实窗口未验证） |
| 严重级别 | P2（增强；无用户数据风险） |
| 发现来源 | 2026-12-03 人类「继续」；G3 计划 `WP-MAP-04` |
| 影响模块 | AG / ED |
| 人类确认 | YES（承接 AG-MAP-ENGINE-02 与人类「继续」指令） |

## 1. 用户可见症状

HTML 交付物中的地图目前只能是静态图片；无法悬浮查看数值、点击图例筛选或缩放。

## 2. 入口点

`visual.render_map({interactive:true})` → `.binder/assets/maps/map-<hash>.html` 片段 → `html_edit(operations=[{op:"embed_html_asset", ...}])` 内联到 HTML。

## 3. 相关规则

- BR-AG-DATA-021（地图渲染与合规）
- BR-ED-DATA-010 / BR-CORE-STATE-001（HTML-UDE 原子事务）
- X-FORBID-004（工作区边界）

## 4. 相关链路

AG-ACTION-ENGINE → AG-TOOL → ED-EDIT

## 5. 生产者块

- `BR-AG-DATA-021-RB-AG-AG-MAP-001` / `-API-...-002`（`src-tauri/src/map/`、`action_providers`）

## 6. 消费者块

- `BR-ED-DATA-010-DATA-ED-ED-EDIT-163`（`src/htmlUde/ops.ts`）

## 7. 路径上的空规则块

无。

## 8. boundary 假设

- 交互片段由本端渲染器生成，仅内联 `.binder/assets/**` 下的 `.html` 资产；不访问网络、不执行用户文档脚本。
- HTML 事务仍为原子暂存 + DiffCard，不改动未触及区段。

## 9. 运行时假设

- HTML 预览沙箱允许文档内联脚本（与既有 HTML-UDE 一致）。
- 交互脚本仅做 viewBox 缩放/平移、tooltip 与图例筛选，无外部依赖。

## 10. 疑似不变量破坏

- 不破坏静态地图路径（`interactive` 缺省 false）。
- 不把任意工作区 HTML 作为脚本注入：`embed_html_asset` 仅接受 `.binder/assets/` 下 `.html`。

## 11. 验证计划

- Rust：交互片段包含 `<script>`、`data-country`/`data-bucket`，静态 PNG 不受影响。
- TS：`embed_html_asset` 展开为 `insert_html`；拒绝非资产路径。
- `cargo test --lib`、`npx vitest`、`tsc`、`governance:audit`。

## 范围结论

允许修改：

```
.governance/active_scope.json
.governance/issues/AG-MAP-ENGINE-03.md
src-tauri/src/map/**
src-tauri/src/ag/action_providers/mod.rs
src-tauri/src/ag/html_ude_tools.rs
src/htmlUde/types.ts
src/services/uiAgentBridge.ts
src/services/agRuntime.test.ts
src-tauri/resources/prompts/format/html.md
docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md
docs/01_modules/AG/A-AG-X-L-06_统一应用动作引擎开发计划.md
scripts/test_governance.test.mjs
```

禁止修改：ADU/ADP/AGENTS/CLAUDE/APC/governance.config.json、docs/research/**、用户文档与数据库。

## 实施与验证（2026-12-03）

- Rust：`map::interactive::wrap` 生成自包含片段（内联 `<style>`/`<script>`：tooltip、滚轮/按钮缩放、拖拽平移、双击复位、图例按分级筛选），零网络/零第三方依赖；国家路径增加 `data-country`/`data-name`/`data-value`/`data-bucket`，图例行增加 `data-bucket`。
- 动作：`visual.render_map` 新增 `interactive` 参数；为 true 时额外产出 `.binder/assets/maps/map-<hash>.html` 并返回 `htmlRelPath` 与 `insertHints.htmlInteractive`。
- HTML：`html_op_catalog` 新增 `embed_html_asset`（15 项）；UI 桥把 `embed_html_asset` 展开为 `insert_html`，仅接受 `.binder/assets/` 下 `.html`（≤2MB、拒绝空片段），失败返回 `HTML_UDE_EMBED_IMAGE_FAILED`。
- 提示词：`format/html.md` 增加交互地图入口。

验证：

- `cargo test --lib map::`：18/18（含交互片段结构与 HTML 资产持久化）。
- `cargo test --lib`：794 passed / 8 failed（均为既有债务，零新增）；`html_op_catalog` 计数同步 15。
- `npx vitest run src/services/agRuntime.test.ts`：新增 2 项（embed_html_asset 展开/拒绝越界与超限）通过，文件 108 项。
- `npx tsc --noEmit`：exit 0。
- `governance:generate` / `audit`：11 条既有 finding，新增 0；`test:governance` 29/30（既有 ED 预算失败）。

未验证/待办：

- 真实窗口：交互片段在 HTML 预览沙箱中的脚本执行、缩放/图例交互尚未人工验证。
- 中国省级（M4）不交付；`resvg` MPL-2.0 第三方许可证清单仍未登记。
