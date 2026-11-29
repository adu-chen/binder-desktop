---
文档编号：SYS-I-P-06
文档状态：A
负责模块：SYS
文档职责：普通 PPTX 演示文稿编辑的跨模块技术架构、对象身份模型、操作契约、Tauri IPC 与状态转移协议（路线 A 纯 Rust 增量引擎）
上游约束：CORE-C-P-01、REQ-CORE-020、ED-M-D-02、A-CORE-C-T-01_三态模型.md
直接承接：DOC / ED / WS / AG / DE 生产实现与 VAL-X-V-06 验收
使用边界：定义跨模块契约与实施顺序；各模块 RULE/REQ_MAP/@GOV 随对应工作包代码落地同步登记，避免空规则阻断审计
变更要求：变更对象身份模型、IPC 契约或裁决状态转移须同步更新本文
---

# 演示文稿编辑跨模块协议（V1 核心闭环）

## 1. 架构总览与路线边界

采用**路线 A（纯 Rust DOC 定点增量引擎 + React ED 画布 + 统一 AG/DE 事务）**，无外部 Node/Electron/LibreOffice 子进程：

- **Rust DOC (`src-tauri/src/doc/pptx_session.rs` 等)**：唯一可写权威。持有只读压缩源包 `Arc<[u8]>` 与按部件（part）和内嵌工作簿（embedded `.xlsx`）的增量覆盖层（overlay）；未触及 ZIP 条目通过 `raw_copy_file` 字节级无损保留。提供会话打开、页面/对象结构投影、类型化操作规划与原子应用、撤销/重做快照及整包序列化。
- **React ED (`src/components/ed/pptx/` + `edStore` / `edService`)**：承载 `EditFormat = 'pptx'` 的活动编辑会话。复刻/复用 PRV 已有渲染能力作为底图，叠加可交互的对象命中框、文本内联编辑、拖拽/缩放手柄、页面缩略图栏与 V1 工具栏。拖拽过程纯本地预览，松手后向 DOC 提交一次 EMU 级操作。
- **Rust WS (`src-tauri/src/workspace/`)**：路径守界（`X-FORBID-004`）、按路径串行原子落盘（写同目录唯一临时文件 → 校验重开 → 原子替换）、磁盘 SHA-256 基线冲突检测与时间轴记录。
- **Rust AG + DE (`src-tauri/src/ag/`, `src-tauri/src/de/`)**：AG 读取文稿大纲/当前页/选中对象摘要，提交 `slide_ops` 类型化操作批次；DE 按 `(workspace_id, turn_id, rel_path)` 聚合每轮每稿一张待裁决卡，支持逐批实时刷新画布、接受/拒绝/取消/保存/后台接受与异常退出后显式重新提案。
- **PRV (`src/components/prv/PptxPreview.tsx`)**：保持只读预览降级通道，用于损坏/加密/旧格式提示或显式只读查看。

## 2. 对象持久身份模型

禁止仅用“展示页号 + 页内短 ID”作为持久化主键（页重排后页号变化，不同页可出现相同 `cNvPr id`）。正式目标引用定义为 `SlideObjectRef`：

```ts
interface SlideObjectRef {
  slidePart: string;          // 如 "ppt/slides/slide1.xml"（独立于当前展示页序）
  shapeId: string;            // p:cNvPr/@id（页内唯一）
  creationId?: string;        // a16:creationId（存在时作为强锚点）
  groupPath: string[];        // 外层组 shapeId 链（顶层为空数组）
  kind: 'title' | 'textbox' | 'shape' | 'picture' | 'table' | 'chart' | 'group' | 'unsupported';
}
```

- 读取投影时，DOC 同时返回当前展示页序 `slideIndex`（1-based，仅用于 UI 显示）与持久引用 `SlideObjectRef`、几何矩形（EMU：`x, y, cx, cy, rot`）、文本摘要、可写能力标记 `capabilities`（如 `['edit_text', 'move_resize', 'edit_chart_data']`）及对象指纹 `objectHash`。
- 写入前校验 `slidePart`、`shapeId`、`groupPath` 与前置条件（`expectedText` / `expectedValue` / `expectedHash`），任一不匹配整批原子拒绝。

## 3. V1 类型化操作契约（`PptxOp`）

人工编辑与 AgentEdit 共用同一 `PptxOp` 枚举（所有坐标单位统一为 EMU，1 mm = 36000 EMU，1 pt = 12700 EMU）：

| 类别 | 操作名 | 关键参数 | V1 语义与保真要求 |
|---|---|---|---|
| **F1 页面** | `add_slide` / `delete_slide` / `duplicate_slide` / `reorder_slides` | `insertAfterSlidePart?`, `slidePart`, `orderedSlideParts` | 维护 `presentation.xml` `sldIdLst`、`_rels` 与 `[Content_Types].xml` 一致；删除后清理无引用关系。 |
| **F1 备注** | `set_slide_notes` | `slidePart`, `text` | 定点更新或创建 `notesSlide`，保留既有格式关系。 |
| **F2 文本** | `set_text` / `replace_text_run` | `target: SlideObjectRef`, `expectedText?`, `newText`, `runIndex?` | 局部改字保留相邻 `<a:r>`、`<a:rPr>`、段落属性 `<a:pPr>` 与占位符继承；支持中文与 XML 实体转义。 |
| **F2 样式** | `set_text_style` | `target`, `fontSizePt?`, `colorHex?`, `bold?`, `italic?`, `align?` | 仅修补指定属性，未指定属性保持继承不变。 |
| **F2 文本框** | `insert_textbox` | `slidePart`, `x, y, cx, cy`, `text` | 在目标页 `p:spTree` 追加合法 `<p:sp>` 文本框并分配唯一 `cNvPr id`。 |
| **F3 图形** | `set_geometry` | `target`, `x, y, cx, cy, rot?` | 定点更新 `<a:xfrm>` 的 `off`/`ext`/`rot`，保留组内局部坐标系语义。 |
| **F3 形状** | `insert_shape` / `set_shape_style` / `delete_object` / `reorder_object` | `slidePart`, `preset`, `fillHex?`, `strokeHex?`, `zOrder` | 支持基本几何预设（矩形/圆角矩形/椭圆/箭头/线条）与基础填充/轮廓/层级调整。 |
| **F4 图片** | `insert_picture` / `replace_picture` | `slidePart`, `sourceRelPath`, `x, y, cx, cy` | 从 workspace 受控读取图片写入 `ppt/media/`，维护页关系与 `[Content_Types].xml`。 |
| **F5 表格** | `set_table_cell` / `insert_table_row` / `delete_table_row` | `target`, `row, col`, `text` | 定点修补 `<a:tbl>` 单元格文本与行结构，保留未改动行列样式。 |
| **F5 图表** | `set_chart_point` | `target`, `seriesIndex`, `pointIndex`, `expectedValue`, `newValue`（`f64`） | **双部件同步**：同时更新 `ppt/charts/chartN.xml` 数值缓存与内嵌 `ppt/embeddings/*.xlsx` 对应单元格；缓存与工作簿不一致时拒绝写入。 |

## 4. Tauri IPC 接口契约（W1–W3 活动会话优先）

| Command | 输入 | 输出 | 说明 |
|---|---|---|---|
| `doc.pptx_open_session` | `workspaceId, relPath` | `sessionId, revision, baseSha256, slideWidthEmu, slideHeightEmu, slides: SlideProjection[]` | 从磁盘受控读取 `.pptx`，建立内存会话并返回可编辑投影（含页面与对象清单）。 |
| `doc.pptx_create_blank` | `workspaceId, relPath` | `sessionId, revision, baseSha256, ...` | WS 守界下生成合法最小 16:9 空白 `.pptx`（含主题/母版/版式/首页）并打开会话。 |
| `doc.pptx_apply_ops` | `sessionId, expectedRevision, ops: PptxOp[], source: 'user' \| 'agent'` | `revision, affectedSlideParts, slides: SlideProjection[], undoDepth, redoDepth` | 原子校验并应用整批操作，推进内存修订并压入撤销栈；失败零变更。 |
| `doc.pptx_undo` / `doc.pptx_redo` | `sessionId` | `revision, affectedSlideParts, slides, undoDepth, redoDepth` | 按会话撤销/重做栈回退或重放整批操作。 |
| `doc.pptx_get_render_bytes` | `sessionId` | `revision, bytesBase64`（或受控临时资源 URL） | 返回当前最新候选修订的 `.pptx` 包供前端画布实时重绘（避免无编辑时重复打包）。 |
| `doc.pptx_save_session` | `sessionId, expectedBaseSha256` | `savedRevision, newBaseSha256, timelineNodeId` | 序列化候选包，经 WS 按路径串行复验磁盘 `baseSha256`、写临时文件校验重开后原子替换，更新 `baseSha256` 并仅清理至 `savedRevision` 的脏状态。 |
| `doc.pptx_close_session` | `sessionId` | `ok` | 释放内存会话句柄。 |

## 5. 代理裁决与并发状态契约（W4–W5）

1. **一轮每稿一卡**：代理单次工具调用提交一批 `PptxOp`（批内原子，批间累积）；成功批次立即更新会话修订并推送受影响页刷新；回合结束/取消/中断时若有 ≥1 个成功批次，则封存一张按 `(workspace_id, turn_id, rel_path)` 聚合的 `PendingDiff` 卡；零成功批次无卡。
2. **运行中按保存（G2 正式策略）**：以文稿为单位在最后一次已提交批次处封存，隔离该回合对该文稿的后续写请求，再按“保存有效 pending 即接受”落盘；界面明确提示。
3. **前卡未决时继续编辑（G2 正式策略）**：允许读稿与无依赖对象的人工编辑/新批次；若新操作依赖前卡新增页、同一 `SlideObjectRef` 或共享部件，执行前阻断并提示先裁决原卡。
4. **异常退出后恢复（承接 `BR-SYS-STATE-005`）**：应用重启执行启动清算，遗留卡进入 `expired / abnormal_exit` 终态；用户可在历史中基于记录的 `PptxOp` + `baseSha256` 发起显式重新提案（生成唯一直接后继新卡，核验最新磁盘基线与权限）。

## 6. 正式实施顺序（G3 工作包计划）

| 工作包 | 核心交付 | 退出验收标准 |
|---|---|---|
| **W1 · DOC 正式编辑核与投影 API** | 升级 `pptx_session.rs`：`SlideObjectRef` 持久身份、完整页面/对象投影读取、合法空白包生成、V1 核心操作集（文本/样式/文本框/几何/基础形状/删改页/备注/表格/图表 `f64` 双部件）、会话级撤销/重做栈、以及 `doc.pptx_*` Tauri IPC 注册。 | Rust 单元 + 往返集成测试全绿（覆盖仓库 3 份真实样本 + 损坏包 + 空白包）；未触及部件字节 100% 一致；`governance:audit` 全绿。 |
| **W2 · ED 演示文稿活动编辑器与画布** | 扩展 `EditFormat` 支持 `'pptx'`；新建 `PptxEditor.tsx`（左侧页缩略图、中央交互画布：复用 PRV 渲染 + 对象命中框 + 文本内联编辑 + 拖拽/缩放手柄、顶部 V1 工具栏、撤销/重做与页面增删重排）。 | 真实前端组件测试通过；支持打开/新建 `.pptx`、选中对象、改中文文本、拖动缩放、增删页、撤销重做。 |
| **W3 · WS 受控原子保存与人工闭环** | 接通 `doc.pptx_save_session`、⌘S/保存全部、外部磁盘冲突检测、脏态关闭保护、PRV 只读降级入口切换。 | **人工编辑里程碑**：编辑保存重开内容与几何一致，磁盘外部修改触发冲突保护不静默覆盖，PowerPoint 重开无修复提示。 |
| **W4 · AG 演示文稿工具与 DE 逐批实时预览** | AG 新增 PPTX 摘要/页读取与 `slide_ops` 工具、选区目标授权；DE 接入按轮聚合卡片、逐批画布刷新、接受/拒绝冲突检查。 | **代理编辑里程碑**：单轮多批工具调用在画布逐批可见、一轮一卡、单批失败原子回滚、拒绝保留无关人工修改。 |
| **W5 · 后台接受、待审迁入与异常退出恢复** | 落地正式数据库迁移（基于最终冻结的 `PptxOp` schema）、后台接受基线复核、待审后打开迁入一次、重启清算后显式重新提案。 | `core_chain` + Mock IPC 全链路通过；V1 验收项逐项核销并生成 Runtime Report。 |
