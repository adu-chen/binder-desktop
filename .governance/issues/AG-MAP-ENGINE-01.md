# Issue Trace · AG-MAP-ENGINE-01 — 内置离线地图引擎 M1（Rust 渲染 + 世界/区域数据地图 + DOCX 落点）

| 项 | 内容 |
|---|---|
| 状态 | READY（M1 自动化通过；真实窗口未验证） |
| 严重级别 | P1（能力缺口；无用户数据风险） |
| 发现来源 | 2026-12-03 人类确认「内置地图引擎」基线（REQ-AG-025） |
| 影响模块 | AG / ED / DE / GW |
| 人类确认 | YES（2026-12-03 确认 G1/G2；G3 计划见 A-AG-X-L-06 §5） |

## 1. 用户可见症状

模型无法在文档中生成「按数值分级设色/气泡/路线」的数据地图；现有 `geoMap` 仅 DOCX、仅 110m 国界高亮，无法跨格式复用。中国专题图因合规路径缺失（编辑标准地图需送审）首版不交付。

## 2. 入口点

`discover_actions` → `invoke_action(visual.render_map)` → `src-tauri/src/map/` 渲染 → 资产写入 → `docx_edit(object.insert_visual kind="geoMap")` 落点。

## 3. 相关规则

- BR-AG-VERIFY-003（动作策略与副作用分级）
- BR-AG-DATA-018（统一应用动作引擎协议）
- BR-ED-DATA-001（视觉对象渲染边界，`src/services/edGeoMapRender.ts`）
- X-FORBID-004（工作区边界）、X-FORBID-006（内容修改必经 Diff Edit）
- 新增 `BR-AG-DATA-021`（离线地图渲染与合规 fail-closed）随本工作包代码登记

## 4. 相关链路

AG-ACTION-ENGINE → AG-TOOL → ED-EDIT

## 5. 生产者块

- `BR-AG-VERIFY-003` 位于 `docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md`
- `BR-AG-DATA-018` 位于 `docs/01_modules/AG/A-AG-I-P-01_代理接口协议.md`
- `BR-ED-DATA-001-RB-ED-ED-EDIT-155` 位于 `src/services/edGeoMapRender.ts`

## 6. 消费者块

- `BR-ED-DATA-001-RB-ED-ED-EDIT-155`（DOCX `object.insert_visual` 落点）
- `BR-AG-VERIFY-001-EFFECT-AG-AG-TURN-077`（回合内工具调用与预算）

## 7. 路径上的空规则块

无新增 `rules: []` 块。`BR-AG-DATA-021` 为新规则，随代码 @GOV 同步登记。

## 8. boundary 假设

- 渲染器：不访问网络、不读取文档正文、不写工作区外路径。
- 资产写入：`<workspace>/.binder/assets/maps/`，同名冲突拒绝覆盖。
- 合规：未取得授权/审图号时 `fail-closed`，不内置中国行政边界数据。

## 9. 运行时假设

- 动作按 `S1_ReversibleLocal` 裁决；内容插入仍走既有 S2 提案，不新增旁路。
- 渲染在后台线程执行，按 spec 哈希缓存；`resvg` MPL-2.0 登记。

## 10. 疑似不变量破坏

- 不破坏「内容修改必经 Diff Edit / DecisionRequest」：地图只生成资产与提案。
- 不破坏工作区边界与零网络：渲染输入不含文档正文，输出不出工作区。
- 不破坏旧 `geoMap` 语义：旧 spec 字段兼容，按 110m 世界图渲染。

## 11. 验证计划

- 单测：投影、TopoJSON 解码、spec 校验、色阶/断点、图例一致性、资产冲突、合规 fail-closed。
- 集成：`visual.render_map` 经动作引擎调用并落资产；DOCX 插入后重开保留元数据。
- `npm run test:plan -- --files <changed_files>` / `npm run test:related` / `governance:audit`。
- 链路日志：`visual.render_map` 的执行事件与资产路径（不含地图内容明文）。

## 范围结论（Scope Lock 输入）

允许修改：

```
.governance/active_scope.json
.governance/issues/AG-MAP-ENGINE-01.md
src-tauri/Cargo.toml
src-tauri/Cargo.lock
src-tauri/src/lib.rs
src-tauri/src/map/**
src-tauri/resources/geo/**
src-tauri/src/ag/action_providers/mod.rs
src/docxUde/blockAndObjectOps.ts
src/docxUde/ude_op_catalog.json
src-tauri/resources/prompts/**
docs/01_modules/AG/A-AG-M-T-01_代理技术设计.md
docs/01_modules/AG/A-AG-M-D-01_代理功能需求描述.md
```

禁止修改：

```
ADU.md / ADP.md / AGENTS.md / CLAUDE.md
docs/00_core/A-CORE-C-P-01_APC.md
governance.config.json
docs/research/**
src-tauri/src/acct/**  src-tauri/src/ast/**  src-tauri/src/kb/**  src-tauri/src/tpl/**  src-tauri/src/cbt/**
用户文档与用户数据库
```

## 实施与验证（2026-12-03）

- 新增 `src-tauri/src/map/`：spec 校验、TopoJSON 解码（含反向 arc 与跨日界线切分）、Natural Earth 投影、分级设色/图例/气泡/路线/比例尺/指北针、SVG 合成、resvg PNG@2x、工作区资产哈希缓存。
- 新增内置底图 `src-tauri/resources/geo/countries-{110m,50m,10m}.json`（Natural Earth，公共领域），按视口自动选择。
- 新增动作 `visual.render_map`（Visual / BackendRust / S1）：渲染并写入 `.binder/assets/maps/`，返回 `relPath` / `legend` / `warnings` / `insertHint`；模型经 `docx_edit(block.insert(imageBlock, src=relPath))` 插入（复用 `edUdeBridge` 既有工作区图片解码）。
- 合规：`scope=china` 或中国专题直接 `AG_MAP_COMPLIANCE_REQUIRED`；未内置任何中国行政边界数据。
- 规则：`BR-AG-DATA-021` 已登记（RULE + @GOV `BR-AG-DATA-021-RB-AG-AG-MAP-001` / `-API-...-002`），ADUS 已刷新。

验证：

- `cargo test --lib map::`：16/16 通过（spec/数据/投影/色带/渲染/光栅化/资产缓存/合规 fail-closed）。
- `cargo test --lib`：792 passed / 8 failed（8 项均为既有债务，见上文同类记录）。
- 动作注册与发现：`action_providers` 测试通过，`discover_actions("数据地图")` 命中 `visual.render_map`。
- 人工视觉冒烟：1920×1080 世界分级设色图（图例/气泡/路线/比例尺/中文字体）渲染正常；修复了 TopoJSON 反向 arc 索引与跨日界线拉丝两处几何缺陷。
- `governance:audit`：11 条既有 finding，新增 0；`test:governance` 29/30（既有 ED 预算失败）。

未验证/待办：

- 真实桌面窗口内的 `invoke_action → docx_edit(imageBlock) → 保存重开` 全链路尚未人工执行。
- `resvg`（MPL-2.0）已写入 `Cargo.toml` 注释；第三方许可证清单文件尚未登记（需产品/法务确认清单位置）。
- PPTX/HTML 落点、HTML 交互层（M2/M3）未实现；中国省级（M4）不交付。
