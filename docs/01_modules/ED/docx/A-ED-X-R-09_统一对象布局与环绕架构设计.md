---
文档编号：ED-X-R-09
文档状态：A
负责模块：ED
文档职责：统一对象布局与文字环绕架构设计（方案 A）——收敛单一布局模型、节点插入/切换语义、画布拖拽坐标、OOXML 双向往返与分页最小安全适配
上游约束：A-ED-M-T-01_编辑器技术设计.md、A-DOC-M-T-01_文档转换技术设计.md、A-ED-X-R-06_编辑器对象能力与修复项规划.md、A-ED-X-R-07_形状对象架构设计.md
直接承接：图片/函数图像/图示、文本框、形状、图表的统一布局重构分批实施
使用边界：定义统一布局数据模型、交互边界、OOXML 映射与分阶段计划；不引入自研行盒排版引擎，不覆盖多边形紧密绕排（wrapTight/wrapThrough 几何裁剪）与浮动表格（w:tblpPr）
变更要求：布局字段、互斥规则、OOXML 坐标换算或阶段边界变更时须同步更新本文
治理成熟度：draft
---

# 统一对象布局与文字环绕架构设计（ED-X-R-09）

## §1 背景与问题定义

当前编辑器中，图片（含函数图像/图示）、文本框（`protectedDocxObject[kind=textbox]`）、形状（`shape`）与图表（`columnChart`）的嵌入/环绕方式由多期补丁叠加而成，存在五处结构性断层：

1. **节点模型分裂**：`image` 为 `inline` 节点（寄生在 `<p>` 内），`textbox` / `shape` / `columnChart` 为 `block` 节点。图片插入在句中时，切换 `topBottom` 会撕裂段落，切换 `square-*` 受限于所在 `<p>`，切回 `inline` 又撑开行高。
2. **浮动模式不可拖动**：`front`（浮于文字上方）与 `behind`（衬于文字下方）脱离文档流后无 `offsetX / offsetY` 坐标与画布拖拽能力，对象只能死钉在锚点处遮挡正文。
3. **多套遗留属性互搏**：`ResizableImage.display`、父段落 `textAlign`、`Shape.anchor/x/y/align`、`ColumnChart.align` 与 `ooxmlWrap` 并存，无统一互斥规则。
4. **分页引擎盲区**：`Pagination.ts` 与 `paginationFastPath.ts` 未感知 `float` / `position: absolute` 对象的占位高度，浮动对象靠近页底易被分页缝截断。
5. **OOXML 解析与写回倒挂**：`docxEngine/parse.ts` 已解析 `imagePosH / imagePosV / imageZOrder / wrapDist*`，但进入编辑态 `docxToPmJson.ts` 后丢弃坐标，写回 `pmToDocxPatch.ts` 固定输出 `posOffset="0"`，导致原文档精确浮动位置一保存即归零。

---

## §2 统一布局数据模型（`ObjectLayout`）

所有可布局对象（`image`、`protectedDocxObject[textbox]`、`shape`、`columnChart`）收敛为同一套布局属性（挂载于 `OoxmlNativeAttrsExtension`，单一真值源）：

```ts
export type ObjectWrapMode =
  | ""              // 嵌入型（inline：随文字基线流动；块级对象默认等价于 topBottom 顺序块）
  | "topBottom"     // 上下型（独立独占行，不与左右文字混排，支持 left/center/right 对齐）
  | "square-left"   // 四周靠左（左浮，右侧文字环绕）
  | "square-right"  // 四周靠右（右浮，左侧文字环绕）
  | "front"         // 浮于文字上方（脱离文档流，z-index 高于正文，支持画布拖拽偏移）
  | "behind";       // 衬于文字下方（脱离文档流，正文覆盖其上，支持画布拖拽偏移）

export interface ObjectLayoutAttrs {
  ooxmlWrap: ObjectWrapMode | null;   // 环绕/嵌入模式
  layoutOffsetX: number | null;       // 相对锚点水平偏移（px，仅 front/behind 生效）
  layoutOffsetY: number | null;       // 相对锚点垂直偏移（px，仅 front/behind 生效）
  layoutZOrder: number | null;        // 相对叠放次序（整数，映射 OOXML relativeHeight 增量）
}
```

### 2.1 属性互斥与归一化规则（纯函数单一入口）
- 切换到 `square-left` / `square-right` / `topBottom` / `""`（嵌入型）时：自动清零非浮动偏移（或保留但不参与渲染），`square-left/right` 与水平对齐（`align` / `textAlign`）互斥。
- 切换到 `front` / `behind` 时：初始化 `layoutOffsetX = layoutOffsetX ?? 0`、`layoutOffsetY = layoutOffsetY ?? 0`，启用画布拖拽定位。
- 历史字段兼容：
  - `ResizableImage.display` 仅作旧 HTML 草稿只读兼容，新操作一律走 `ooxmlWrap`；
  - `Shape.anchor / x / y` 逐步收敛到 `ooxmlWrap + layoutOffsetX/Y`，写回时统一换算 EMU（`1px = 9525 EMU`）。

---

## §3 插入与模式切换语义

### 3.1 默认插入纠偏
- **图片 / 函数图像 / 图示**：通过工具栏或弹窗新插入时，若光标位于非空文本段落中间，**默认在当前段落后新建独立图片段落并置 `ooxmlWrap = "topBottom"`**（避免将一句话从中间劈开）；用户显式切换为「嵌入型（行内）」时才回落为字符级混排。
- **文本框 / 形状 / 图表**：默认以独立块插入；用户可通过 Ribbon 或快捷浮条一键切换 6 种模式。

### 3.2 句中图片切换保护（自动提升）
- 当一张图片当前处于**含文字段落内部**（`!standalone`），且用户主动将其切换为 `topBottom`、`square-left` 或 `square-right` 时：
  - 统一经单一 ProseMirror 事务将图片从句中提升为该段落前/后的独立锚点图片段落（保留全部图片属性与 `blockId` 稳定），防止 `display: block` 或 `float` 撕裂所在段落。
- 当切换为 `front` 或 `behind` 时：保持锚点段落不分裂，图片以 `position: absolute` 零占位悬浮，用户可直接拖拽移动。

### 3.3 `front` / `behind` 画布拖拽定位
- 处于 `front` 或 `behind` 模式且选中对象时，鼠标按住对象本体（非缩放手柄、非文本框内部文字编辑态）拖动即可实时预览 `transform: translate(dx, dy)`，松手提交单次事务更新 `layoutOffsetX` / `layoutOffsetY`（边界夹紧在纸张内容区内，防拖出画布失踪）。
- 拖动期间挂 `body.ed-obj-dragging`，自动隐藏快捷浮条并显示实时坐标气泡（如 `X: 120px, Y: 24px`）。

---

## §4 OOXML 双向映射契约

| `ObjectLayout` | DrawingML（图片/图表 `wp:anchor`） | VML（形状/文本框 `v:shape`） |
| :--- | :--- | :--- |
| `ooxmlWrap = ""` | `<wp:inline>` | 无 `<w10:wrap>`（流式内联） |
| `ooxmlWrap = "topBottom"` | `<wp:anchor>` + `<wp:wrapTopAndBottom/>` | `<w10:wrap type="topAndBottom"/>` |
| `ooxmlWrap = "square-left"` | `<wp:anchor>` + `<wp:positionH><wp:align>left</wp:align>` + `<wp:wrapSquare wrapText="bothSides"/>` | `mso-position-horizontal:left` + `<w10:wrap type="square" side="right"/>` |
| `ooxmlWrap = "square-right"` | `<wp:anchor>` + `<wp:positionH><wp:align>right</wp:align>` + `<wp:wrapSquare wrapText="bothSides"/>` | `mso-position-horizontal:right` + `<w10:wrap type="square" side="left"/>` |
| `ooxmlWrap = "front"` | `<wp:anchor behindDoc="0" relativeHeight="251658240+z">` + `<wp:positionH/V><wp:posOffset>` + `<wp:wrapNone/>` | `position:absolute;margin-left:Xpt;margin-top:Ypt;z-index:251658240+z` + `<w10:wrap type="none"/>` |
| `ooxmlWrap = "behind"` | `<wp:anchor behindDoc="1" relativeHeight="251658240+z">` + `<wp:positionH/V><wp:posOffset>` + `<wp:wrapNone/>` | `position:absolute;margin-left:Xpt;margin-top:Ypt;z-index:-251658240+z` + `<w10:wrap type="none"/>` |

- **导入（`docxToPmJson.ts`）**：从 `parse.ts` 的 `imagePosH / imagePosV / imageZOrder` 或原始 XML 中的 `<wp:posOffset>` / VML `margin-left / margin-top` 还原 `layoutOffsetX / layoutOffsetY / layoutZOrder`（EMU ÷ 9525 → px）。
- **写回（`pmToDocxPatch.ts`）**：`front` / `behind` 写回真实 `Math.round(offsetPx * 9525)` 到 `<wp:posOffset>`（及 VML `margin-left/top`），不再硬编码为 `0`。

---

## §5 分页引擎最小安全适配

不重构 `Pagination.ts` 的行盒引擎，仅增加两项最小安全守卫：
1. **浮动块计高守卫**：当分页测量遇到含 `square-left` / `square-right` 的锚点块及其紧随正文段落时，考虑浮动对象的物理高度下界（`bottom = Math.max(paraBottom, floatBottom)`），防止浮动图/文本框被分页缝腰斩。
2. **浮层锚点绑定**：`front` / `behind` 对象随锚点段落一起归属同一页；若 `layoutOffsetY` 导致对象底边超出页脚安全区，分页提示/渲染层夹紧显示而不破坏文档逻辑坐标。

---

## §6 分阶段实施计划与验收标准

| 阶段 | 交付内容 | 核心验收标准 |
| :--- | :--- | :--- |
| **Phase 1：布局模型收口与句中提升** | 统一 `ObjectLayoutAttrs` 扩展与纯函数命令 `setObjectWrapMode`；句中图片切 `topBottom / square-*` 自动提升为独立锚点段落；新插图片默认独立 `topBottom`；消除 `align` 与 `ooxmlWrap` 冲突 | 句中图片切换任意模式不撕裂段落；默认插图不把句子劈成两半；单测全绿 |
| **Phase 2：浮动拖拽定位与坐标往返** | `front` / `behind` 支持图片/文本框/形状/图表画布拖拽更新 `layoutOffsetX / layoutOffsetY`；`docxToPmJson` ↔ `pmToDocxPatch` 双向读写 `posOffset` 与 `relativeHeight` | 浮于上方/衬于下方可自由拖动不挡字；保存重开及 Word 打开位置精确保留 |
| **Phase 3：分页最小安全适配与视觉验收** | `Pagination.ts` 浮动高度计高守卫 + 跨页安全回归 + 真机 Chrome/Tauri 视觉核验 | 跨页浮动图/文本框不被分页缝截断；`test:related` 与 `governance:audit` 全绿 |

---

## 变更记录

| 日期 | 版本 | 变更内容 |
| :--- | :--- | :--- |
| 2026-11-27 | v1.0 | 初版：完成统一对象布局与文字环绕架构设计（方案 A），定义单一布局模型、句中图片提升、浮动拖拽坐标、OOXML 双向往返与三阶段实施路线 |
