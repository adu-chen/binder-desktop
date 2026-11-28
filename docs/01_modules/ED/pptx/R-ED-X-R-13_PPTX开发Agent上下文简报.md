---
文档编号：ED-X-R-13
文档状态：R
负责模块：ED
文档职责：面向 PPTX 预览与编辑开发 Agent 的专属上下文简报，将跨格式工程范式精确映射为 PPTX 领域约束与反照搬红线
上游约束：CORE-C-P-01、ED-M-D-02、ED-X-R-12
直接承接：PPTX（BPptx）预览与编辑后续阶段开发
使用边界：本简报仅作开发引导与上下文对齐（状态 R）；产品范围与验收以 A-ED-M-D-02 和 A-VAL-X-V-06 为权威源
变更要求：PPTX 引擎地基、架构裁决或验收矩阵更新时同步核对
---

# PPTX 预览与编辑开发 Agent 上下文简报

> **投喂说明**：阅读本简报前，必须先完整阅读总纲 [R-ED-X-R-12_多格式预览与编辑工程范式.md](../R-ED-X-R-12_多格式预览与编辑工程范式.md)。
> 总纲约束你“必须达到与 DOCX 同等的工程水准”，本简报约束你“**如何按 PPTX 的原生本质去实现，绝不把 PPTX 做成横版 Word**”。

---

## §1 PPTX 的本质模型（为什么它不是 DOCX）

PPTX 是**固定画布尺寸的二维场景图（Scene Graph）+ 四级样式继承体系 + 多部件关系包**：
- **空间模型**：每页 Slide 是固定 EMU 坐标画布（如 16:9 / 4:3），元素按绝对坐标 `(x, y, cx, cy)`、旋转/翻转变换、Z 序层级、嵌套分组（`p:grpSp` 拥有独立子坐标系 `chOff`/`chExt`）以及连接符端点绑定组织。
- **继承模型**：`theme1.xml` → `slideMaster` → `slideLayout` → `slide` 四级级联；占位符（`p:ph`）的位置、字体、字号、颜色、项目符号往往不在当前 `slideN.xml` 中显式写出，而是继承自版式/母版。
- **复合载荷**：一张幻灯片内同时承载富文本形状、矢量路径、图片裁剪、音视频媒体关系、表格、图表（**图表 XML 缓存 + 内嵌 `.xlsx` 工作簿双源**）、SmartArt（`dgm:data` + 布局/样式/绘图部件）、OLE 嵌入载荷、切换与时间线动画（`p:timing`）。

---

## §2 禁止照搬 DOCX 的 6 条红线（Anti-Patterns）

开发 PPTX 时，以下 DOCX 模式**严禁直接套用**：

1. **禁止引入 TipTap / ProseMirror 作为整页或整稿宿主**：PPTX 没有跨页流式排版，也不应使用 `documentLayout` 分页引擎。局部文本框内编辑可使用轻量富文本/选区模型，但宿主核心必须是二维场景图画布（`PptxEditor`）。
2. **禁止抹平四级继承链**：修改某页文本框局部文字或颜色时，不得把从母版/版式继承来的属性全部“烤死（flatten）”写成内联属性；必须保留未改动 run 的 `<a:rPr>`、字段（`<a:fld>`）与继承关系。
3. **禁止用简单整段替换覆盖复杂 `<p:txBody>`**：当前脚手架 `patchShapeTxBodyXml` 仅作 Phase 0 文本演示（只取第一段 `pPr`/`rPr` 重建）；正式 F2 实现必须做到**选区/run 级外科更新**，保留相邻 run、超链接、项目符号、文本方向与自适应设置。
4. **禁止修改图表时只改缓存不改内嵌工作簿**：PowerPoint 编辑图表数据时读取的是内嵌 `xl/embeddings/*.xlsx`；F5 图表编辑必须保证 `chartN.xml` 缓存与内嵌工作簿双源同步，否则在 PowerPoint 中一点击“编辑数据”就会回弹或报错。
5. **禁止忽视组内坐标与连接符绑定**：`p:grpSp` 内部元素的坐标位于组的子空间（`chOff`/`chExt`），移动/缩放/解组必须执行精确仿射换算；连接符（`p:cxnSp`）需维护起点/终点 `stCxn`/`endCxn` 绑定。
6. **禁止修改母版/版式却不计算影响页**：F6 要求明确区分“本页覆盖”与“继承”，修改母版/版式时（尤其代理操作）必须在 UI 与 `DiffCard` 中明确列出受影响的页面范围。

---

## §3 9 大不变式在 PPTX 上的精确映射

| 总纲不变式 | PPTX 专属落地方案 |
|---|---|
| **1. 原件安全** | 原生 `.pptx` 在 `PRV` 只读预览（`PptxPreview.tsx`）；编辑统一走新建或显式派生 `*.draft.pptx`（`BPptx` / `TERM-DOC-006`）。 |
| **2. 原生真值** | `src/pptxEngine/v2SessionStore.ts` 持有 `baseBytes` + 解析后的 `SlideDeck` + 结构化增量操作/覆写集；保存成功后原子推进 `baseBytes`。 |
| **3. 外科写回与受保护对象** | 仅改被触碰的 `slideN.xml` / `slideLayout` / `slideMaster` / `chart` / `.rels` / `[Content_Types].xml` / `media/`；未改页面与部件逐字节透传。**受保护对象**（已有公式、墨迹、3D、批注、厂商扩展、范围外图表/SmartArt/动画变体）提供可辨识预览/占位并原字节留存。 |
| **4. 稳定锚点** | 页面用 `slideId` + `slide.path`；对象用 `p:cNvPr@id` + 所在 XML 部件与精确区间 `anchor.range`；跨页复制/重排时正确重分配 `rId` 与 `cNvPr@id` 避免冲突。 |
| **5. 共享内核、隔离运行** | `PptxPreview` 与 `PptxEditor` 复用 `src/components/prv/pptx-parser/`、`pptxEngineBridge.ts`、`pptxSlideRenderer.tsx`、`pptxChartRenderer.tsx`、`pptxPresetShapes.ts` 与嵌入字体加载；选区、拖拽、缩放、撤销栈仅属于 `PptxEditor`。 |
| **6. 宿主/保存硬门禁** | 复用 `editorHostRegistry`（`pptx` 槽位）+ `edSessionAdapter`（`bpptx` 外部宿主单飞保存）+ `binder:doc-restored` 重载；**必须补齐 Rust 侧 PPTX 包校验器**（校验 `presentation.xml`、`sldIdLst`、slide `.rels`、`[Content_Types].xml`、媒体引用无悬空）+ `WS_SAVE_CONFLICT` + 原子写。 |
| **7. 人机同源与能力清单** | 遵循 `logical_state_preview` + 无头 `BPptx` 会话 + 按轮按稿一张 `DiffCard`；建立 `bpptx-agent-capabilities.json`（对标 `bdocx-agent-capabilities.json`），显式声明 F1–F9 各项操作的可用性与往返分级。 |
| **8. 样式/主题还原** | 完整消费 `theme` + `slideMaster` + `slideLayout` 颜色方案（`clrMap`/`schemeClr`）、主题字体（`+mj-lt`/`+mn-ea`）与占位符几何继承。 |
| **9. 真样本量化收口** | 覆盖 F1–F9 与 macOS 音视频（MP4 H.264+AAC / M4A / MP3 / WAV）样本；每阶段交付均需在 **Microsoft PowerPoint** 实际打开核对排版、图表数据编辑、动画播放与无修复弹窗。 |

---

## §4 当前仓库已有地基清单（可直接复用，勿重复造轮子）

在动手前，务必先读懂以下已存在的生产代码与设计文档：
- **需求与验收权威源**：
  - [A-ED-M-D-02_演示文稿编辑需求.md](A-ED-M-D-02_演示文稿编辑需求.md)（F1–F9 范围与兼容边界）
  - [A-VAL-X-V-06_演示文稿编辑验收矩阵.md](A-VAL-X-V-06_演示文稿编辑验收矩阵.md)
  - [R-ED-X-R-11_演示文稿编辑文档索引.md](R-ED-X-R-11_演示文稿编辑文档索引.md)（注意：需先核对 G2 技术设计与 `REQ-ED-020~028` 的 `REQ_MAP` 门禁状态）
- **前端预览与渲染内核（已内化）**：
  - [src/components/prv/pptx-parser/](../../../../src/components/prv/pptx-parser/)
  - [PptxPreview.tsx](../../../../src/components/prv/PptxPreview.tsx)、[pptxEngineBridge.ts](../../../../src/components/prv/pptxEngineBridge.ts)、[pptxSlideRenderer.tsx](../../../../src/components/prv/pptxSlideRenderer.tsx)、[pptxChartRenderer.tsx](../../../../src/components/prv/pptxChartRenderer.tsx)、[pptxPresetShapes.ts](../../../../src/components/prv/pptxPresetShapes.ts)
- **前端编辑宿主与会话脚手架（已打通基础闭环）**：
  - [PptxEditor.tsx](../../../../src/components/ed/PptxEditor.tsx)（已接 `edSessionAdapter`、`EditorStatusBar`、`binder:doc-restored`、缩略图条、缩放）
  - [src/pptxEngine/index.ts](../../../../src/pptxEngine/index.ts)（已有 Phase 0 `patchPptxPackageBytes` 文本级外科写回骨架）
  - [src/pptxEngine/v2SessionStore.ts](../../../../src/pptxEngine/v2SessionStore.ts)
- **后端地基**：
  - [src-tauri/src/doc/pptx_session.rs](../../../../src-tauri/src/doc/pptx_session.rs)
  - `docService.openPptxPackage` / `save_ooxml_package` 通道

---

## §5 建议推进顺序与关键验收哨卡

1. **治理与包校验先行**：补齐/核对 G2 技术设计与 `REQ_MAP`；在 Rust `doc` 模块补齐 PPTX 包结构硬校验器，确保任何写回坏包都无法落盘。
2. **核心画布与页面/文本/图形（F1 + F2 + F3）**：页面增删复制重排与依赖保真 → 选区/run 级富文本外科编辑（保留继承与相邻 run）→ 形状/线条/连接符/组合/对齐吸附/撤销重做。
3. **媒体、表格与图表（F4 + F5）**：图片裁剪与音视频嵌入/播放（macOS 四类音频视频基线）→ 表格单元格富文本与合并拆分 → 六类图表及**内嵌工作簿同步写回**。
4. **主题母版、SmartArt/OLE 与动画放映（F6 + F7 + F8）**：母版/版式继承与覆盖区分 → 三类 SmartArt 数据与显示同步 + OLE 负载摘要保真 → 切换/动画时间线 + 放映。
5. **整稿构建、AgentEdit 与真样本收口（F9 + Phase 4）**：建立 `bpptx-agent-capabilities.json`，打通批量提案、单轮单卡、取消/冲突回滚；在 PowerPoint 逐项完成 F1–F9 真样本往返验收并输出诚实分级表。

---

## 变更记录

| 日期 | 版本 | 变更内容 |
|---|---|---|
| 2026-11-28 | v1.0 | 初版：基于总纲 `ED-X-R-12` 与当前仓库 `PptxEditor`/`pptxEngine` 地基，制定 PPTX 开发 Agent 专属简报。 |
