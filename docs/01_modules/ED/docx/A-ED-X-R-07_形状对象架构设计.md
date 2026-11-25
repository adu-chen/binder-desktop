---
文档编号：ED-X-R-07
文档状态：A
负责模块：ED
文档职责：形状（DrawingML）对象的架构设计——数据模型、OOXML 映射、节点属性、读写阶段划分、交互与环绕方案、风险与排期
上游约束：A-ED-M-T-01_编辑器技术设计.md、A-DOC-I-P-01_文档转换接口协议.md、BDOCX-STRUCTURED-EDIT-PROTOCOL-01、A-ED-X-R-06
直接承接：形状读/写/编辑的实现分批；本文是唯一权威设计，实施细节写 Issue Trace
使用边界：本文只定架构与阶段；不含具体实现代码，也不承诺排期
变更要求：模型字段、OOXML 映射或阶段划分变化时更新本文并注明决定
治理成熟度：draft
---

# 形状对象架构设计

## §1 为什么形状要单独设计

形状不是"另一种段落"，它有四个与既有对象不同的性质：

1. **双命名空间**：位于 `w:drawing` 内，几何/样式在 DrawingML（`a:` / `wps:`），而锚点与环绕在 WordprocessingML（`wp:`）；
2. **浮动定位**：除行内外，还支持相对页面/段落/字符的绝对定位与文字环绕，直接影响分页测量；
3. **自带文本**：形状内部可含段落（`wps:txbx` → `w:txbxContent`），渲染时是"对象里有富文本"；
4. **可交互**：需要选中、八向缩放手柄、旋转、拖拽移动——与表格/图片共用对象选中模型（#6b）。

## §2 数据模型（已落地：`src/services/edShapeModel.ts`）

```ts
ShapeModel = {
  preset: "rect" | "roundRect" | "ellipse" | "line" | "arrow",
  anchor: "inline" | "floating",
  geometry: { x, y, width, height, rotation? },   // px，写回换算 EMU（×9525）
  style: { fillColor?, strokeColor?, strokeWidthPx?, text?, textColor?, textSizePt?, textAlign? },
  shapeId: string,                                 // 会话内稳定 id
}
```

设计取舍：

- **单位统一 px**：与编辑器 CSS 一致，写回时集中换算，避免散落的 EMU 运算；
- **只支持 5 个预设**：先覆盖矩形/圆角矩形/椭圆/直线/箭头，Freeform 与组合形状不进第一版；
- **样式是白名单字段**：不暴露任意 DrawingML 属性，写回时只表达这些字段，其余保持原样（未改动块字节保留）；
- **校验与颜色归一化是纯函数**：读取、编辑、写回三处共用同一套规则。

## §3 OOXML 映射

| 模型字段 | OOXML 位置 |
|---|---|
| preset | `wps:wsp/wps:spPr/a:prstGeom@prst`（rect/roundRect/ellipse/line/straightConnector1） |
| geometry.x/y/width/height | `wp:inline`/`wp:anchor` → `wp:extent@cx/@cy` + `a:xfrm/a:off@x/@y` |
| rotation | `a:xfrm@rot`（60000 = 1 度） |
| fillColor | `a:solidFill/a:srgbClr@val` |
| strokeColor/strokeWidthPx | `a:ln/a:solidFill/a:srgbClr@val` + `a:ln@w`（EMU） |
| 文本 | `wps:txbx/w:txbxContent/w:p…` |
| 锚定与环绕 | `wp:inline` 或 `wp:anchor`（`wp:wrapSquare`/`wp:wrapNone` 等） |
| shapeId | `wp:docPr@id`/`@name`（读取时保留，写回时沿用） |

读取侧现状：形状目前落在**受保护 opaque 对象**（`protectedKind=shape/shapeGroup`），只有降级文本；
因此第一步是"把 opaque 升级成结构化形状模型"，而不是从头造读取。

**实施注意（P1c 前置发现）**：打开侧 HTML 由元素循环直接渲染，不经过块 IR；
给形状加 HTML 表示必须改元素渲染，否则原生与 HTML 两条路径表示不一致（双跑会失败）。

## §4 编辑器节点与属性

新增 `shape` 节点（atom，`selectable: true`），attrs 与模型字段一一对应：

```
shape { preset, anchor, x, y, width, height, rotation, fillColor, strokeColor,
        strokeWidthPx, shapeId, docxIndex?, layoutSection? }
```

内部文本（形状里的文字）第一版**只读**：渲染为节点内的只读文本，不进入 TipTap 文档模型；
这样避免"对象里嵌富文本"带来的选区/撤销复杂度，等编辑需求明确后再做嵌套编辑。

## §5 分阶段实施

| 阶段 | 内容 | 验收 |
|---|---|---|
| **P1 读取** | 原生读取 `wps:wsp` → `ShapeModel` → 投影 → 编辑器 `shape` 节点（替代 opaque） | 含形状的真实文档打开后显示形状（矩形/椭圆/直线）；**P1 全部完成**（解析器 / IR 投影 / HTML 表示与解析 / 块识别 / 编辑器节点与只读渲染） |
| **P2 渲染** | 节点 view 用 SVG 绘制（矩形/圆角/椭圆/线/箭头 + 填充描边 + 文本） | 视觉与 Word 近似；不影响分页测量 |
| **P3 选中与手柄** | 复用 #6b 对象选中；八向缩放手柄 + 旋转 + 拖拽移动（仅 inline） | 拖动改尺寸/位置，属性面板同步 |
| **P4 写回** | `shape` 节点 → 变更集 → 原生生成 `w:drawing/wps:wsp`；未改动保持字节 | 与 HTML 保存影子对照一致；往返稳定 |
| **P5 插入** | 工具栏/浮动条"插入形状"（矩形/椭圆/直线/箭头），默认 inline | 插入后可选中、可改尺寸、保存重开 |
| **P6 浮动与环绕** | `wp:anchor` + 环绕（none/square），并接入分页测量 | 浮动形状不破坏分页；导出后 Word 中位置正确 |

行内形状可经块变更集和 HTML 回退路径保存。修改导入行内形状时只补丁编辑涉及的属性，保留原有文字、扩展和其余节点。浮动锚定仍保留来源 XML。

## §6 交互方案（与 #6c 一致）

- **选中**：沿用 #6b（Esc/点击 → NodeSelection）；浮动条按注册表显示"上移/下移/复制/删除/属性"；
- **手柄**：八向缩放 + 旋转柄，仅在选中时显示；拖拽产生一次性事务（可撤销）；
- **属性面板**：preset（只读）、宽高、旋转、填充/描边、文本（只读）；
- **工具栏**：只在"插入"里加"形状"分组（矩形/圆角矩形/椭圆/直线/箭头），不在工具栏放尺寸编辑。

## §7 风险

| 风险 | 应对 |
|---|---|
| 浮动形状影响分页测量 | P6 前只支持 inline；P6 需要单独的测量方案（把形状视为定高块） |
| 形状内部富文本带来选区/撤销复杂度 | 第一版文本只读，不进入文档模型 |
| 原文档形状样式复杂（渐变/阴影/组合） | 白名单字段；未表达属性在未改动时保持原字节 |
| 与受保护对象语义冲突 | 只把可解析的 `wps:wsp` 升级为 `shape`；组形状与图表仍归 opaque |

## §7.1 P2 视觉校准：真实样本实测（2026-11-15）

样本：`文字文稿1.docx`（7 个形状）。实测结果：

| 观察 | 影响 |
|---|---|
| **7/7 为浮动锚定**（`wp:anchor` + `wrapNone` + `positionH/V posOffset`） | 目前按行内渲染，页面位置不准；浮动定位属 P6 |
| 预设：`rect`、`straightConnector1` 支持；`borderCallout1`、`downArrowCallout`、`irregularSeal1`、`lightningBolt` **不支持** | 5/7 仍为受保护对象；标注类 callout 是否纳入需决策 |
| 填充/描边走 **`wps:style`**（`fillRef`/`lnRef` + `schemeClr accent1`），**没有 `a:solidFill`** | 当前解析不到颜色 → 落到默认色，观感不符；**P2 首要修复** |
| `a:ln@w` 缺失（线宽来自主题 `lnStyleLst`） | 线宽会退化为默认值 |
| `a:xfrm` 带 `flipH/flipV` | 未解析，翻转形状会显示反向 |
| 形状内无文本 | 文本样式（字号/颜色/对齐）尚未解析，但本样本未触发 |

P2 待办（按影响排序）：
1. 主题色解析：`theme1.xml` 的 `a:clrScheme` + `wps:style/fillRef|lnRef` 的 `schemeClr`（含 lumMod/lumOff）；
2. 主题线宽：`lnRef@idx` → 主题 `lnStyleLst` 宽度；
3. `flipH/flipV` 解析与 SVG 变换；
4. callout 类预设是否纳入（需产品决策与路径绘制）；
5. 浮动定位（P6）。

## §7.2 P2 完成情况

| 项 | 状态 |
|---|---|
| 主题色（fillRef/lnRef + lumMod/lumOff） | ✅ |
| 主题线宽（lnRef idx → 标准三档） | ✅（自定义 lnStyleLst 未解析） |
| flipH/flipV | ✅ |
| callout（borderCallout1 / downArrowCallout） | ✅ 近似几何（avLst 未解析） |
| irregularSeal1 / lightningBolt | ❌ 不支持（装饰类） |
| 浮动定位 | P6 |

## §7.3 行内编辑与写回

- 插入菜单提供矩形、圆角矩形、椭圆、直线与箭头。对象选中后显示八向缩放及旋转手柄，属性面板提供尺寸、角度、填充及描边色。
- 手柄拖动时预览，释放时提交一个编辑事务。源块次序变化走带来源锚点的 HTML 写回。形状几何修改及新建可走块变更集。
- 验证范围包括编辑器组件实拖、原生插入、两种保存路径的几何往返。P6 浮动锚点、环绕和逐页视觉对照单独验收。

## 变更记录

| 日期 | 版本 | 变更内容 |
|---|---|---|
| 2026-11-15 | 原记录 | 首版：模型落地（`edShapeModel`）、6 阶段划分、交互沿用 #6b/#6c 方案 |
| 2026-11-20 | 原记录 | 接入行内形状手柄、属性、插入与双路径写回；浮动布局仍待验证 |
| 2026-11-24 | 归档修订 | 归入 DOCX 专题，统一变更记录格式。 |
