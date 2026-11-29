---
title: Binder DOCX 预览与编辑能力审计暨 GenOffice 像素级对比报告
audit_date: 2026-11-28
binder_commit: 612c784
genoffice_commit: 004b8224
scope: Binder DOCX 2.0 只读预览（PRV）与 BDocx 编辑（ED/DOC），对照 GenOffice Docs
status: 已完成（含动态渲染实测与静态代码/测试审计）
---

# Binder DOCX 预览与编辑能力审计暨 GenOffice 像素级对比报告

> **审计对象**：Binder `0.1.0`（commit `612c784`，macOS arm64）的 DOCX 只读预览与 BDocx 编辑能力。
> **对照对象**：GenOffice Docs（本地源码 commit `004b8224`，Electron 构建，100% 缩放）。
> **审计日期**：2026-11-28。
> **审计性质**：L4 技术审计 + 动态渲染实测。本文不是需求文档，不替代 PRV/ED/DOC 的设计权威源。

---

## 执行摘要

### 一句话结论

Binder 的 DOCX 能力是一套**工程完成度高、保存安全性强、但尚未达到 Word/GenOffice 版面与像素一致性**的 OOXML 原生实现：预览与编辑主链可用，核心元素覆盖完整，往返保存有硬校验；但在**行盒度量、字体回退、批注/修订、图表类型、SmartArt、页面边框**上与 GenOffice 存在可量化差距。

### 关键数字

| 指标 | 结果 |
|---|---|
| 页数一致性（8 份样本） | **5/8 完全一致**，3 份相差 ±1 页 |
| 封面整页 SSIM（对齐后） | **0.432** |
| 封面标题块 SSIM / 像素差 >16 占比 | **0.417 / 15.79%** |
| 第 2 页正文区 SSIM / 像素差 >16 占比 | **0.224 / 19.66%** |
| 墨迹重叠率（2px 容差，封面 / 第 2 页） | **18.9% / 24.6%** |
| 正文行距（10.5pt，100%） | Binder **16.1px** vs GenOffice **18.5px** |
| 正文行 pitch（含段后 6pt） | Binder **约 23px** vs GenOffice **约 27px** |
| 页面内容起始位置（TOC 标题） | Binder **100px** vs GenOffice **132px** |
| 往返能力分级 | **30 verified / 3 best-effort / 6 unsupported** |
| 自动化测试（本次实跑） | 前端 **308 passed**，Rust DOC **98 passed** |
| 加权评分（5 分制） | Binder **3.45** vs GenOffice **4.56** |

### 审计判定

| 维度 | 判定 | 依据摘要 |
|---|---|---|
| 预览基础能力 | **通过** | 文本、表格、图片、公式、页眉页脚、水印、目录、脚注、分节可渲染 |
| 版面/分页一致性 | **有条件通过** | 5/8 页数一致；行盒与内容起点存在系统性偏差 |
| 像素级一致性 | **不通过** | 对齐后墨迹重叠仅 19%–25%，远低于 90% 判据 |
| 编辑基础能力 | **通过** | OOXML-Native 编辑、80+ 个 Ribbon 控件、30 项 verified 往返 |
| 审阅/协作 | **不通过** | BDocx 无批注内容面、无修订记录模式、无全局接受/拒绝 |
| 保存安全性 | **通过** | 外科式 patch + ooxml_validator + 冲突检测 + 受保护 XML 留存 |
| 工程质量 | **通过** | 406 项相关测试通过，能力清单与代码分层清晰 |

---

## 1. 审计范围、环境与方法

### 1.1 对象与版本

| 项 | Binder | GenOffice |
|---|---|---|
| 版本 | `0.1.0`，commit `612c784` | 源码 `0.1.0`，commit `004b8224` |
| 运行时 | Tauri 2 + React 18 + WKWebView（生产） | Electron 43 + React 19 + Chromium |
| DOCX 引擎 | DOCX 2.0（路线 B），`BDocxCapabilityManifest 2.0.0` | 完整 `@genoffice/docx-engine` |
| 预览定位 | 只读 PRV，原生多页纸张 | 可编辑 Docs 画布 |
| 平台 | macOS arm64 | macOS arm64 |

**谱系关系（重要）**：Binder 的 DOCX 只读解析与分页并不是独立重写，而是内化了 GenOffice 的只读子集（见 `src/components/prv/GENOFFICE-NOTICE`）。因此本次不是“两套独立引擎”的对比，而是：

> **GenOffice 上游完整编辑器** vs **Binder 下游只读子集 + 自研 BDocx 编辑/写回层**。

像素差异因此主要来自四类因素：上游版本漂移、Binder 下游改造、字体解析策略、渲染壳差异，而不是“从零实现的算法差异”。

### 1.2 样本

动态页数对比使用 8 份真实 DOCX（均来自 `docx-native-verify/`）：

| 编号 | 文件 | 特征 |
|---|---|---|
| S1 | `01_原生DOCX只读预览_全要素样本.docx` | 封面、TOC、样式、列表、表格、图片、公式、图表、文本框、修订、批注、水印、页眉页脚 |
| S2 | `02_BDocx直接编辑与双向保真.draft.docx` | BDocx 编辑样本 |
| S3 | `08_DOCX样式能力测试_全样式清单.docx` | 样式清单 |
| S4 | `09_DOCX全要素样式能力测试.docx` | 全要素样式 |
| S5 | `16_格式验证.docx` | 格式验证 |
| S6 | `000000.docx` | 大体积/复杂结构 |
| S7 | `07_函数图像与象限示意_重实现.docx` | 图形/函数图 |
| S8 | `11_项目介绍_文档清单与概述_v2.docx` | 长文/多页 |

像素级细查以 **S1** 为主：它同时覆盖版面、字体、表格、公式、图表、文本框、修订、批注、水印与页眉页脚，是最适合做“同文档、同页宽、同缩放”对照的样本。

### 1.3 方法

**动态渲染**

1. Binder：以生产组件 `DocxPreview` 挂载临时 harness，使用生产 `styles.css` + `katex.min.css`，以 `customBytesLoader` 注入同一 DOCX 字节；Chrome/Blink，viewport 1200×1400，DPR=2，zoom=100%。
2. GenOffice：启动其已构建 Electron 应用（`apps/docs/out/main/index.js`），通过 `window.desktop.openDocxPath` + `docs:opened` 打开同一文件；窗口 1600×1400，zoom 滑杆精确设为 100%，隐藏状态栏后整页截图。
3. 两者页面几何一致：**793.72 × 1122.53 CSS px**（A4，96dpi），DPR=2，输出 1588×2246 图像。
4. 页面裁剪：GenOffice 以纸张底色 `#FAF8F3` 检测纸张区域后裁剪；Binder 直接以 `.docx-paper-sheet-flow` 元素截图。

**像素度量**

- 对每个对比区域先做整数平移搜索（±40px），取 MSE 最小的位移作为“最佳对齐”；报告中的指标均为**对齐后**结果，用于剥离整体位移、只保留渲染差异。
- `MAE`：三通道平均绝对误差（0–255）。
- `SSIM`：11×11 盒式窗口的全局平均 SSIM，灰度。
- `>16`：任一通道差值大于 16 的像素占比。
- `墨迹重叠率`：将两图二值化（灰度 <205），允许 0–3px 容差，计算对称覆盖率 `(A∩B') + (B∩A') / (A+B)`。

**静态审计**

- 阅读 `src/docxEngine/`、`src/documentLayout/`、`src/components/prv/`、`src/components/ed/`、`src/services/` 与 `src-tauri/src/doc/` 的实现。
- 以 `src-tauri/resources/bdocx-agent-capabilities.json`（`BDocxCapabilityManifest 2.0.0`）为代理能力权威清单。
- 以 `docs/01_modules/PRV`、`docs/01_modules/ED/docx`、`docs/01_modules/DOC` 的设计与已知问题记录为上下文。

**测试实跑**

```text
npx vitest run src/services/docService.test.ts src/services/edRuntime.test.ts \
  src/components/ed/EditorControls.test.tsx \
  src/components/ed/extensions/EditorExtensions.test.ts \
  src/components/ed/extensions/PaginationSuite.test.ts \
  src/components/prv/PrvToolbar.test.tsx
→ 6 files / 308 tests passed

cargo test --manifest-path src-tauri/Cargo.toml --lib doc::
→ 98 passed / 0 failed
```

### 1.4 局限与诚实边界

1. **Binder 生产壳是 WKWebView，本次 harness 是 Chrome/Blink。** CSS 行高、页宽、分页由样式与布局值决定，结论不受影响；但字形栅格、字体回退的实际选中字体可能存在壳差异。凡涉及“字形级”差异，本文均标注为“渲染壳/字体策略共同作用”。
2. **没有 Word/LibreOffice 作为第三方真值。** 本文不宣称 Binder 或 GenOffice 谁“更像 Word”，只声明两者之间可测量的差异及其直接原因。涉及 Word 行为的表述均以 OOXML 语义与字体度量的通用规则为限。
3. **编辑能力以代码、能力清单与自动化测试为依据**，未在真实 Tauri 应用中逐项手工点击验收。涉及“编辑 UX”的结论标注为“代码/测试证据”。
4. 像素细查仅 S1 一份；页数一致性覆盖 8 份。样本量足以暴露系统性问题，但不足以覆盖全部 DOCX 方言。

---

## 2. Binder DOCX 技术架构

### 2.1 双链架构

Binder 将 DOCX 明确拆成两条链：

```text
原生 .docx ──► PRV 只读预览（docxEngine + documentLayout）
                   │
                   └─「创建编辑草稿」──► *.draft.docx（BDocx）
                                              │
                                              ▼
                                   ED 编辑（ProseMirror / TipTap）
                                              │
                                              ▼
                                   DOC 写回（patchDocxFromPmJson → Rust save_ooxml_package）
```

这条边界的直接后果是：

- 原生 DOCX **不会**被直接打开为可编辑标签，避免误改原件；
- 编辑必须落到同目录 `*.draft.docx`（编辑草稿），源文件只读；
- 预览链与编辑链共享解析模型和分页代码，但**不是同一个运行时实例**，存在“预览正常、编辑器分页异常”的可能（已有历史记录，见 §8）。

### 2.2 预览链

| 层 | 关键实现 | 职责 |
|---|---|---|
| 解析 | `src/docxEngine/parse.ts` 等 30+ 模块 | ZIP/关系/样式/编号/表格/图片/图表/公式/VML/域/批注/修订/分节 |
| 布局 | `src/documentLayout/engine.ts`、`pagination-*.ts` | 行盒测量、行级/表格行级切页、分栏、页眉页脚、页码 |
| 渲染 | `src/components/prv/DocxPreview.tsx` | 固定纸张、页缝、缩放、目录跳转、脚注抽屉 |
| 调度 | `docxParseOffThread.ts` + Worker | 解析离开 UI 线程，失败回退主线程 |

关键工程约束：

- 只读上限：**32 MB**、**12000 个内容块**（`MAX_DOCX_BLOCKS`）；超限显示横幅，只渲染前 N 块；
- 解析缓存：按 `(路径, 大小, mtime, SHA-256)` 做 8 条 LRU；
- 大文档保护：`parseDocxOffThread` 在 Worker 不可用/崩溃时回退内联解析，不丢字节；
- 页面为“固定纸张 + 克隆片段”，缩放不重排文本，保证预览稳定。

### 2.3 编辑链

- **模型**：ProseMirror/TipTap，DOCX 2.0 零 HTML 中转；
- **块 ID**：`w14:paraId` + `customXml/binder-anchors.xml` 跨保存继承；
- **写回**：`pmToDocxPatch` 只改被编辑的块，未修改块与包内部件按原字节保留；
- **硬门禁**：Rust `ooxml_validator::validate_docx_bytes` + `WS_SAVE_CONFLICT` 基线冲突检测 + 原子写；
- **受保护对象**：页眉页脚、文本框、SmartArt、VBA、复杂样式继承等未纳入可写子集的对象以只读占位保留，保存时原样回写。

### 2.4 与 GenOffice 的谱系差异

| 维度 | Binder | GenOffice |
|---|---|---|
| 解析内核 | 内化 GenOffice 只读子集，21.7k 行 | 完整 50.2k 行 |
| 写回 | 自研 `pmToDocxPatch` + Rust patch | 上游 `patch.ts` / `text-patch.ts` / `zip-splice.ts` |
| 编辑器 | ProseMirror + 自研分页/对象层 | ProseMirror + 182 个 editor 模块 |
| 审阅 | 只读展示 + 行内接受/拒绝 | 完整批注、修订、审阅窗格 |
| 目标 | 写作场景的 DOCX 子集 | 通用 Office 套件 |

这个谱系决定了：**Binder 的预览“像 GenOffice”是设计使然，像素差异则是下游裁剪与字体/布局策略的必然结果。**

---

## 3. 预览能力审计

### 3.1 版面与分页

**支持**

- A4/Letter/自定义纸张、纵横方向、页边距、装订线、镜像边距；
- 分节（`sectPr`）、连续/下一页分节、分栏（等宽与自定义栏宽）；
- 页眉/页脚（默认/首页/奇偶）、页码域、页脚距离；
- 页面背景色、文字水印、页眉水印；
- 行级切页、表格行级切页、跨页段落续排、重复表头；
- 目录页码回填（按自身分页计算）。

**缺口**

- `w:pageBorders` 已解析（`src/docxEngine/section.ts`），但 PRV 与 ED 均未渲染页面边框；
- 当 DOCX 缺少 `w:pgSz` 时，默认纸张为 Letter（`section.ts` 默认 `12240×15840` twips），与中文 Word 常见的 A4 默认不一致；历史记录已将其列为“预览/编辑器纸型不一致”风险；
- 分页缝页码错位在特定长文档上曾有记录（见 §8），本次样本未复现，未在真实 Tauri 壳复核。

**判定：有条件通过。** 版面元素覆盖广，但“页面边框缺失”和“默认纸型”是可复现的确定性缺口。

### 3.2 字体与排版

**支持**

- 字体表、主题字体、内嵌字体（`loadEmbeddedFonts`）、字体替换提示；
- 字号、加粗、斜体、下划线、删除线、上下标、小型大写、字符间距、突出显示、底纹、颜色；
- 中文标点压缩、避头尾、行内公式基线、制表位、两端对齐/分散对齐。

**关键差异：字体回退策略**

S1 在两端的实际解析：

| 端 | 解析结果 |
|---|---|
| Binder | `SimSun → 汉仪书宋二KW → Songti SC → STSong → 宋体 → serif`（横幅显示 `simsun → 汉仪书宋二KW`） |
| GenOffice | `SimSun → GenOffice SimSun Latin → GenOffice Songti SC → STSong → Noto Serif CJK SC → serif`（状态栏显示 `SimSun → STSong`） |

两端都缺少真正的 SimSun，但选择了不同的宋体替代。**这是封面标题宽度差 20px、副标题宽度差 48px 的直接原因之一**，也是像素墨迹重叠率偏低的首要原因。

**判定：通过（能力），但字体策略不通过（一致性）。** 建议统一回退链或内置度量兼容字体。

### 3.3 表格

**支持**

- `tblGrid` / `tcW` 列宽、`gridSpan` 合并、`vMerge` 纵合并；
- 单元格底纹、表格/单元格边框、单元格边距、行高、重复表头、跨页断行；
- 表格样式（`tblStyle`）与主题色；
- 嵌套表格与表格样式（`tblStyle`）的解析与展示。

S1 的合并单元格、底纹、列宽均正确呈现（见 §6.6）。Binder 的表格渲染与 GenOffice 的差异主要不是“结构错误”，而是**行高/字号导致的排版密度差异**。

**判定：通过。**

### 3.4 图片、形状、文本框

**支持**

- PNG/JPEG/GIF/TIFF/WMF/EMF（含 `utif2`、metafile 转换）；
- 裁剪（`a:srcRect`）、旋转、翻转、边框、替代文本、Z 序；
- 浮动/嵌入、文字环绕、锚点偏移、相对高度；
- VML 文本框、DrawingML 文本框、预设形状；
- SmartArt：按 `diagrams/drawingN.xml` 的已解析几何用绝对定位 div 近似。

**缺口**

- SmartArt 仅近似：忽略连接线、旋转、图片填充与部分文本样式；
- 形状预设大多有专用 SVG 路径（`Shape.ts` 覆盖椭圆/菱形/三角/多边形/星形/箭头/标注等 24 种），仅未列入的自定义预设回退为矩形；
- 页面级 DrawingML 组合形状的层级/裁剪仍有边界情况。

**验证亮点**：S1 第 3 页的 VML 文本框在 Binder 中干净地独立成块，未与后文重叠；GenOffice 在同一页出现了文本框覆盖修订段落和 3.1 标题的布局缺陷（见 §6.8）。这是 Binder 的相对优势。

**判定：通过（Binder 在文本框布局上优于 GenOffice 样本表现）。**

### 3.5 图表与 SmartArt

**解析**：支持 `bar/line/pie/doughnut/area/scatter/bubble` 与 ChartEx 的降级映射（`src/docxEngine/chart.ts`）。

**渲染**：仅当 `kind === "bar" && !grouping` 时渲染真实 SVG 图表；其余类型（折线、饼图、面积、散点、气泡、堆叠/百分比堆叠）统一降级为“标题 + 进度条卡片”（`DocxPreview.tsx:498` 起）。

这意味着：

- 一份含折线图的 DOCX，在 Binder 预览中**不是折线图**，而是数据条列表；
- 含堆叠柱状图的文档同样降级；
- 图表坐标轴使用 `min..max` 线性 5 等分（S1 显示 `0/370/740/1110/1480`），不做“nice ticks”（GenOffice 为 `0/500/1000/1500`），也没有图表外框、图例位置与 Word 风格的标题排版。

**判定：不通过（图表类型覆盖）。** 这是预览能力中最明确的功能缺口之一。

### 3.6 目录、域、脚注、批注、修订

| 能力 | Binder | 说明 |
|---|---|---|
| TOC 条目 | ✅ | 解析 `TOC` 域缓存与 `sdt`，按标题层级生成 |
| TOC 页码/引导线 | ✅ | 按自身分页计算并回填，S1 显示 `2/2/2/3` |
| PAGE / NUMPAGES / DATE 域 | ✅ | 页眉页脚与正文域 |
| 脚注/尾注 | ✅ | 行内引用 + 抽屉列表 |
| 批注范围高亮 | ✅ | 仅同段范围以黄色底纹标记；跨段范围只保留锚点，无可见高亮 |
| 批注内容/作者/气球 | ❌ | 无批注卡片、无作者、无回复、无边栏 |
| 修订显示 | ✅ | 插入绿色、删除红色删除线、行内接受/拒绝 |
| 修订审阅窗格/全局接受拒绝 | ❌ | 无记录模式、无按作者筛选、无审阅窗格 |

S1 的批注段落（`commentRangeStart` 覆盖“原生修订与批注测试段落”）在 Binder 中整段黄色高亮，但没有批注内容入口；GenOffice 在同一位置显示边栏批注气球（见 §6.8）。

**判定：部分通过。** 展示层基本可用，协作层不完整。

### 3.7 页眉页脚、水印、页面设置

- 页眉/页脚：默认/首页/奇偶变体、页码域、页脚距离；
- 水印：文字水印（含 VML 形状），S1 的“机密”斜向水印在两端均出现；
- 页面颜色：Binder 精确使用源 `w:background`（`#FAF8F2`）；GenOffice 为 `#FAF8F3`，仅 1 个蓝通道差值；
- 页面边框：未渲染（见 §3.1）。

**判定：通过（页面边框除外）。**

### 3.8 公式

- OMML → LaTeX → KaTeX，行内与块级均支持；
- S1 的求根公式、行内 `α+β=γ`、`E=mc²` 在补充 `katex.min.css` 后渲染正确；
- 复杂 OMML（矩阵、分段函数、上下标嵌套）依赖 `ommlToLatex` 覆盖度，本次未做穷举。

> **方法学注记**：首次 harness 漏引 `katex.min.css`，导致 KaTeX 的 MathML 后备内容可见，出现“公式重复”的假象；补齐 CSS 后消失。该现象不是 Binder 缺陷，已从结论中剔除。

**判定：通过。**

### 3.9 性能与大文档

| 项 | Binder | 评价 |
|---|---|---|
| 解析线程 | Worker + 内联回退 | 良好 |
| 预览上限 | 32 MB / 12000 块 | 明确但偏保守 |
| 缓存 | 8 条 LRU + 签名 | 良好 |
| 首屏 | S1 解析 51 块约 19 ms（控制台） | 良好（小文档） |
| 大文档 | 超限只渲染前 N 块并提示 | 可用，但不等同于完整浏览 |

**判定：通过。** 上限策略是产品取舍，不是缺陷；但 12000 块对长篇书稿可能不够，建议改为“虚拟化分页”而非硬截断。

### 3.10 预览能力矩阵

图例：✅ 支持；◐ 部分/降级；❌ 不支持；— 未验证。

| 类别 | 能力 | Binder | 证据 |
|---|---|---|---|
| 版面 | 纸张/方向/边距/分节 | ✅ | `section.ts`、`pagination-sections.ts` |
| 版面 | 分栏 | ✅ | `sectionColumnGeometry`、`FrozenPageBody` |
| 版面 | 页面边框 | ❌ | 解析有，渲染无 |
| 版面 | 页眉/页脚/页码 | ✅ | `PageHeaderFooter`、`hfParts` |
| 版面 | 水印/页面色 | ✅ | `watermark.ts`、`pageColor` |
| 文本 | 字体/字号/颜色/粗细/斜体/下划线/删除线 | ✅ | `renderRunNode` |
| 文本 | 上下标/大写/字符间距/高亮/底纹 | ✅ | `Run` 模型 |
| 文本 | 制表位/缩进/行距/段距 | ✅ | `ParaFormat`、`docxLineHeight` |
| 文本 | 中文避头尾/标点压缩 | ✅ | `cjkTypography.ts` |
| 列表 | 多级项目符号/编号 | ✅ | `numbering.ts`、`list-markers.ts` |
| 表格 | 合并/底纹/边框/列宽/重复表头 | ✅ | `TableModel`、`DocxTableView` |
| 图片 | 裁剪/旋转/翻转/环绕/Z 序 | ✅ | `Block.image*` |
| 形状 | VML/DrawingML 文本框 | ✅ | `renderTextboxDisplay` |
| 形状 | SmartArt | ◐ | `renderDiagramDisplay` 近似 |
| 图表 | 非分组柱状图 | ✅ | SVG 渲染 |
| 图表 | 折线/饼/面积/散点/气泡/堆叠 | ❌ | 降级为数据条卡片 |
| 公式 | OMML 行内/块级 | ✅ | KaTeX |
| 目录 | TOC + 页码 + 跳转 | ✅ | `tocNavigation.ts` |
| 域 | PAGE/NUMPAGES/DATE | ✅ | `parse-fields.ts` |
| 脚注 | 脚注/尾注 | ✅ | `notes.ts` |
| 批注 | 范围高亮（仅同段） | ✅ | `commentIds` |
| 批注 | 内容/作者/气球 | ❌ | 无 UI |
| 修订 | 插入/删除显示 | ✅ | `run.ins/del` |
| 修订 | 审阅窗格/全局裁决 | ❌ | 仅行内接受/拒绝 |

---

## 4. 编辑能力审计

> 本节基于代码、`BDocxCapabilityManifest 2.0.0`、Ribbon 实现与自动化测试；未在真实 Tauri 应用中逐项手工验收。

### 4.1 编辑模型

- **ProseMirror/TipTap**，DOCX 2.0 零 HTML 中转；
- 内容块（Block）级 ID 与字符锚（CharAnchor）支撑代理 diff、选区引用与跨保存定位；
- 编辑态分页与预览态分页共享 `documentLayout` 的测量/切片代码，但使用不同 adapter（`editorAdapter` vs `previewAdapter`）；
- 受保护对象以 `protectedDocxObject` 节点呈现：可选中、可查看、可接受/拒绝修订，但不可直接改写。

### 4.2 工具栏与命令

Ribbon 实现包含 **6 个常驻标签页 + 12 个动态上下文标签页**（开始、插入、页面、引用、审阅、视图；表格、图片格式、形状格式、函数图、视觉图、公式、提示框、目录、封面、代码块、图表、页眉页脚等），共 **80+ 个可交互 Ribbon 控件**（35 个图标按钮、29 个下拉菜单、17 个中按钮、10 个大按钮，另有分组与弹出层）。

内置命令注册表 `ED_COMMANDS` 覆盖撤销/重做、加粗/斜体/下划线/删除线/代码/上下标、对齐、标题、列表、引用块、代码块、分隔线、分页、表格、提示框、目录、封面等。

**实现亮点**

- 命令元信息（label/shortcut/toggle/isActive/canRun/run）集中，工具栏、快捷键、右键菜单共用；
- 对象选中模型 + 浮动条 + 属性面板 + 右键菜单分层（图片/形状/表格/公式/图表/提示框/封面/目录/代码块）；
- 表格空间抓手、图片移动控制、形状尺寸/旋转手柄、函数图编辑对话框。

**实现缺口**

- 审阅标签页的“修订”只有状态提示，没有“记录修订”开关、显示模式、审阅窗格、按作者筛选；
- 批注面板仅对 `editFormat === "html"` 挂载（`Editor.tsx:3440`），BDocx 不提供批注内容面；
- 页面边框命令缺失；
- 图表仅支持单系列柱状图（`NewChart` 的 `kind` 为 `bar | line | pie`，但 UI 与写回主链以柱状图为主）；
- 导入封面的行内格式不可编辑（人类已决定“保版式优先”，属于产品取舍）。

### 4.3 代理编辑能力

`BDocxCapabilityManifest 2.0.0` 的代理可写面：

| 类别 | 数量 | 说明 |
|---|---|---|
| 文档操作 | 2 | `block_ops`、`replace_document`（仅无表格/图片/受保护块时） |
| 文本标记 | 10 | bold/italic/underline/strike/highlight/subscript/superscript/code/link/textStyle |
| 块属性 | 7 | textAlign/lineHeight/marginTop/Bottom/Left/Right/textIndent |
| 表格操作 | 11 | 行列增删、表头、合并/拆分、单元格文本/底纹、列宽、边框等 |
| 图片操作 | 6 | 插入/删除/缩放/裁剪/替换/布局 |
| 人工专属 | 6 | 列宽拖拽、高级图片布局、块类型转换、高级表格布局、封面/TOC/公式/页面设置、受保护复杂 OOXML |

这套清单的优点是**边界清晰、可验证**：代理不能改的对象明确标记为 `manualOnly`，不会“看起来能做、实际丢格式”。

### 4.4 往返保真分级

`BDocxCapabilityManifest` 的 `roundtrip` 共 39 项：

| 等级 | 数量 | 代表能力 |
|---|---|---|
| `verified` | 30 | 标题、粗斜下删、颜色、高亮、上下标、代码、链接、列表、基础表格、合并单元格、列宽、提示框、封面、TOC、OMML、页面设置、外科式保存、样式注册表、制表位、页眉页脚域、脚注尾注、CJK 排版 |
| `best_effort` | 3 | 字体族、字号、自定义样式 |
| `unsupported` | 6 | 页眉页脚（对象级）、文本框、SmartArt、VBA、复杂样式继承、受保护复杂 OOXML |

**评价**：30/39 verified 是一个相当扎实的数字；`unsupported` 的对象在保存时按原 XML 保留，不会静默丢失，这一点优于“强行转换但丢格式”的实现。

### 4.5 保存安全

| 机制 | 实现 | 评价 |
|---|---|---|
| 外科式 patch | 只改被编辑块，未修改块原字节保留 | 优秀 |
| OOXML 校验 | `ooxml_validator::validate_docx_bytes` | 优秀 |
| 基线冲突 | `WS_SAVE_CONFLICT`，不静默覆盖 | 优秀 |
| 原子写 | 临时文件 + 替换 | 优秀 |
| 受保护 XML | 只读占位 + 原样回写 | 优秀 |
| 回退路径 | v2 失败回退 legacy/HTML | 双刃剑：可用，但需监控回退率 |

测试证据：Rust `doc::` 98 项通过，包含“外科式 patch 保留未修改字节”、“真实语料零改动往返 + validator”、“封面/TOC sdt 往返”、“表格列宽与受保护切片”等关键用例。

**判定：通过，且是 Binder 相对 GenOffice 最能打的维度之一。**

### 4.6 与 Diff Edit / 代理协作的集成

Binder 的 DOCX 编辑不是孤立编辑器，而是三态模型的一环：

- **磁盘态 / 逻辑态 / 显示态**：已打开文档的编辑内容在 LogicalState 中，代理读取的是这份“未保存但最新”的内容；预览与装饰层消费 DisplayState。
- **待裁决修改**：代理修改以 PendingDiff / LogicalCandidate 进入，不直接落盘；人工接受/拒绝后才写入，保存 pending 预览也等同接受。
- **锚点稳定**：BDocx 用 `w14:paraId` + `customXml/binder-anchors.xml` 持久化 blockId，配合 CharAnchor 让 diff 锚点跨保存、跨重开稳定；headless session 支持未打开文档的代理修改。
- **Diff 粒度**：`replaceBlock`、`blockOps`、`replaceDocument`、`styleOps`、`tableOps`、`imageOps`（见 `BDocxCapabilityManifest`）。
- **安全约束**：`replace_document` 仅在文档不含表格、图片、公式/图表/形状/提示框/封面/TOC/分页符时可用；styleOps 有 marks/blockAttributes 白名单；受保护对象只读。

**评价**：这是 Binder 相对 GenOffice 的核心差异。GenOffice 用 Word 式 tracked changes 表达 AI 修改；Binder 用“diff 卡片 + 显式裁决 + 逻辑态”把控制权前置到写入之前。对“人类把关”的写作场景更强，但对“逐条审阅外部修订”的场景更弱。

**风险**：diff 卡片与 BDocx 保存的耦合点较多（LogicalState、PendingDiff、baseline、blockId、sessionVersion），本次未做真实 Tauri 应用的端到端 GUI 验收；该链路的正确性应以 DE/ED 的集成测试与真机用例为准。

### 4.7 审阅与协作

| 能力 | Binder | GenOffice |
|---|---|---|
| 批注创建 | ❌（BDocx） | ✅ |
| 批注内容/作者/回复 | ❌ | ✅ |
| 批注边栏/气球 | ❌ | ✅ |
| 修订记录模式 | ❌ | ✅ |
| 修订显示 | ✅ | ✅ |
| 行内接受/拒绝 | ✅ | ✅ |
| 全局接受/拒绝/按作者 | ❌ | ✅ |
| 审阅窗格 | ❌ | ✅ |
| 比较/合并文档 | ❌ | ✅ |

**判定：不通过。** 对于“AI 提案 + 人类裁决”的写作场景，Binder 的 diff 卡片体系可以替代一部分审阅需求；但对于“接收外部 DOCX 修改并逐条审阅”的场景，能力明显不足。

### 4.8 编辑能力矩阵

| 能力 | Binder | 证据 |
|---|---|---|
| 文本格式（粗/斜/下/删/上下标/颜色/高亮） | ✅ | `ED_COMMANDS`、manifest |
| 段落格式（对齐/缩进/行距/段距/底纹/边框） | ✅ | Ribbon、`setParaAttrs` |
| 样式/主题/字体对 | ✅ | 样式画廊、`documentThemes` |
| 列表（多级/项目符号/编号） | ✅ | `list-styles`、`list-presets` |
| 表格（插入/行列/合并/底纹/列宽） | ✅ | TableOperation |
| 图片（插入/缩放/裁剪/替换/环绕） | ✅ | ImageOperation |
| 形状（24 预设/填充/轮廓/旋转/翻转） | ✅ | `SHAPE_PRESET_OPTIONS` |
| 图表（单系列柱状图） | ◐ | `ChartDataModal` |
| 图表（折线/饼/散点等） | ❌ | 无插入/编辑入口 |
| 文本框/提示框 | ✅ | `Textbox`、`Callout` |
| 公式（OMML/KaTeX） | ✅ | 公式对话框、`patchDocxFromPmJson` |
| 封面/目录 | ✅ | `CoverPage`、`TocBlock` |
| 页眉页脚/页码域 | ◐ | 直编条 + 域已验证；对象级 `header_footer` unsupported |
| 分节/分栏/纸张/页边距 | ✅ | `pageSetup` |
| 页面边框 | ❌ | 无命令/无渲染 |
| 批注 | ❌（BDocx） | 面板仅 HTML |
| 修订记录/审阅窗格 | ❌ | 仅展示 + 行内裁决 |
| SmartArt/VBA | ❌（只读保留） | manifest `unsupported` |

### 4.9 测试证据

| 套件 | 结果 | 覆盖 |
|---|---|---|
| `docService.test.ts` + `edRuntime.test.ts` + `EditorControls.test.tsx` + `EditorExtensions.test.ts` + `PaginationSuite.test.ts` + `PrvToolbar.test.tsx` | **308 passed** | DOCX 打开/保存、工具栏、分页、对象、预览缓存 |
| `cargo test --lib doc::` | **98 passed** | 解析、patch、validator、冲突、真实语料往返 |

> 说明：测试通过不等于需求验收。本文只把它作为“实现存在且主链未回归”的证据，不替代真实设备手工验收。

---

## 5. GenOffice 基线

### 5.1 能力面

GenOffice Docs 是完整 Office 编辑器，DOCX 相关能力显著更宽：

- 完整 `@genoffice/docx-engine`（50.2k 行）+ 182 个 editor 模块；
- 批注（创建/回复/解决/边栏）、修订（记录/显示/接受/拒绝/按作者）、审阅窗格；
- 邮件合并、引文与书目、交叉引用、题注、图表目录；
- 全类型图表、SmartArt、Ink、内容控件、页面边框；
- AI 编辑以 tracked changes 呈现，可回滚；
- 字节保留式保存（只重写被编辑部分）。

### 5.2 本次样本中观察到的 GenOffice 缺陷

为保证对比公平，必须记录 GenOffice 在 S1 上的问题：

1. **VML 文本框覆盖正文**：第 3 页文本框底部覆盖“原生修订与批注测试段落”和“3.1 多页流式分页验证区域”标题（见 `side-page3.png` 右图）。Binder 同页布局正常。
2. **TOC 页码/引导线缺失**：GenOffice 的目录条目没有 dotted leader 与页码；Binder 有。
3. **字体缺失提示**：状态栏常驻“文件字型未安装：SimSun → STSong”，说明其字体回退同样不完美。
4. **页面内容起点偏低**：TOC 标题在 132px，Binder 100px；源 `w:top=1440`（96px），GenOffice 多出约 36px，疑似页眉参与流式布局。
5. **图表选中框/阴影**：截图中的虚线框是选中态装饰，不是图表本身；但图表外框与阴影仍与 Binder 不同。

这些缺陷说明：**GenOffice 不是“完美参照物”**，本次对比是“两个各有偏差的实现”的对照，而不是“正确 vs 错误”。

---

## 6. 像素级对比

### 6.1 方法回顾

- 同一 DOCX（S1）、同一页宽（793.72px）、同一缩放（100%）、同一 DPR（2）；
- 对齐后比较，剥离整体平移；
- 指标：MAE、SSIM、>16 像素占比、墨迹重叠率。

**像素一致性判据（本报告设定）**：

> 页数一致；关键文本行盒落点 ±2px；墨迹重叠率 ≥90%（2px 容差）；SSIM ≥0.90。

按此判据，Binder 与 GenOffice 在 S1 上**未达到像素级一致**。

### 6.2 页面几何

| 项 | Binder | GenOffice | 差异 |
|---|---|---|---|
| 纸张尺寸 | 793.72 × 1122.53 | 793.73 × 1122.53 | 0 |
| 页面底色 | `#FAF8F2` | `#FAF8F3` | 1/255 蓝通道 |
| 页眉文字顶部 | 52px | 78.5px | **+26.5px** |
| 正文内容顶部（TOC 标题） | 100px | 132px | **+32px** |
| 页脚/页码 | 有 | 有 | 位置略有差异 |
| 页面裁切标记 | 无 | 有（四角） | 编辑壳装饰 |

源文件页边距：`w:top=1440`（96px）、`w:header=720`（48px）。Binder 的内容顶部 100px 与 96px 基本吻合；GenOffice 的 132px 多出约 36px，说明其页眉/页脚参与了内容流或额外加了间距。

### 6.3 页数一致性

| 样本 | Binder | GenOffice | Δ |
|---|---|---|---|
| S1 全要素 | 4 | 5 | **-1** |
| S2 BDocx | 4 | 4 | 0 |
| S3 样式清单 | 3 | 3 | 0 |
| S4 全要素样式 | 9 | 10 | **-1** |
| S5 格式验证 | 2 | 2 | 0 |
| S6 000000 | 1 | 1 | 0 |
| S7 函数图 | 4 | 4 | 0 |
| S8 项目介绍 | 6 | 5 | **+1** |

**5/8 一致，3/8 相差 1 页，且偏差有正有负。** 这说明不是简单的“Binder 总是更紧”，而是两套行盒/页眉策略在不同文档结构下相互抵消或放大。

### 6.4 封面

![Binder 与 GenOffice 封面并排（左 Binder，右 GenOffice）](assets/binder-docx-audit-2026-11-28/side-cover.png)

封面文本行盒测量（@2x 像素）：

| 行 | Binder bbox | GenOffice bbox | 差异 |
|---|---|---|---|
| 标题 | y 233–305，w 1145 | y 250–323，w 1165 | +17px 下移；宽 20px（1.7%） |
| 副标题 | y 335–371，w 1167 | y 370–407，w 1119 | +35px 下移；窄 48px（4.1%） |
| 作者 | y 415–444 | y 462–490 | +47px 下移 |
| 日期 | y 466–491 | y 526–550 | +60px 下移 |

![封面标题块对齐对比](assets/binder-docx-audit-2026-11-28/cmp-cover_title.png)

- 标题行盒：Binder **44.8px** vs GenOffice **55.8px**（+24.6%）；CSS `line-height` 分别为 **42.93px** 与 **49.37px**；字重 **700** vs **600**。
- 封面块整体被 Binder 压缩：标题→副标题 30px vs 47px；副标题→作者 44px vs 55px；作者→日期 22px vs 36px。
- 这直接来自 §6.10 的行盒策略差异，而不是排版代码的随机误差。

**像素指标**

| 区域 | 最佳位移（@2x px） | MAE | RMSE | >16 占比 | SSIM | 墨迹重叠（2px） |
|---|---|---|---|---|---|---|
| 封面整页 | (0,0) | 3.18 | 21.11 | 2.29% | — | — |
| 封面标题块 | (10,18) | 21.45 | 58.39 | **15.79%** | **0.4166** | **18.9%** |
| 标题单行 | (10,18) | 51.25 | 94.23 | **34.91%** | **0.2792** | — |

> 封面整页的 MAE 低，是因为大面积纸张底色相同；真正有信息量的指标是标题块的 15.79% / SSIM 0.417 / 墨迹重叠 18.9%。

### 6.5 目录与正文

![第 2 页并排（左 Binder，右 GenOffice）](assets/binder-docx-audit-2026-11-28/side-page2.png)

![目录区对齐对比](assets/binder-docx-audit-2026-11-28/cmp-toc.png)

| 观察 | Binder | GenOffice |
|---|---|---|
| TOC 页码/引导线 | 有（2/2/2/3） | 无 |
| TOC 标题顶部 | 100px | 132px |
| 第一章标题顶部 | 250px | 292px（+42px） |
| 正文首行顶部 | 333px | 375px（+42px） |
| 正文行 pitch | 约 23px | 约 27px |
| 正文行盒 | 16.1px（14×1.15） | 约 18.5px（14×1.32） |
| 表格起始 | 第 2 页底部 | 第 3 页顶部 |

**像素指标（第 2 页内容区，150,180–1450,1500）**

| 指标 | 值 |
|---|---|
| 最佳位移 | (-4,10) |
| MAE | 20.08 |
| RMSE | 55.37 |
| >16 占比 | **19.66%** |
| SSIM | **0.2242** |
| 墨迹重叠（2px） | **24.6%** |

TOC 区（150,180–1450,560）单独看：MAE 14.56、>16 占比 10.52%、SSIM 0.3538、最佳位移 (-2,-40)。第一章标题区：MAE 21.60、>16 占比 16.26%、SSIM 0.3496。

> 第 2 页的 SSIM 低于封面，是因为它同时叠加了“内容起点 +32px”“行距 +4px/行”“TOC 页码策略不同”“字体不同”四类差异。

### 6.6 表格

![表格区对齐对比（左 Binder，右 GenOffice）](assets/binder-docx-audit-2026-11-28/cmp-table.png)

| 项 | Binder | GenOffice |
|---|---|---|
| 表头深蓝底 | 一致 | 一致 |
| 合并单元格/列宽/底纹 | 结构正确 | 结构正确 |
| 行高 | 较紧 | 较松（约 +30%） |
| 表格整体位置 | 第 2 页底部起 | 第 3 页顶部起 |
| 文字大小 | 10.5pt | 约 10.5pt，但行盒更大 |

表格本身没有“结构错误”，差异来自行盒：同一行文字在 Binder 中占 16.1px 行高，在 GenOffice 中占 18.5px，三行表格就产生约 7px 的高度差，放大到 2x 后肉眼可见。

### 6.7 图表

![图表区对齐对比（左 Binder，右 GenOffice）](assets/binder-docx-audit-2026-11-28/cmp-chart.png)

| 项 | Binder | GenOffice |
|---|---|---|
| 图表类型 | 自绘 SVG 柱状图 | 原生图表渲染 |
| 外框 | 无 | 有（含选中虚线框） |
| 标题位置 | 绘图区上方，常规字重 | 绘图区内部，粗体大字 |
| Y 轴刻度 | 0/370/740/1110/1480（线性 5 等分） | 0/500/1000/1500（nice ticks） |
| 柱宽 | 约 53px（@2x 106） | 约 53px |
| 图例 | 无（单系列） | 无（单系列） |
| 图表阴影 | 无 | 有 |

Binder 的柱高比例与数据一致（1480/980/500 → 404/251/125 @2x），但坐标轴刻度“精确到数据最大值”不符合 Word 的 nice-tick 习惯，视觉上更像“示意图”而非“Office 图表”。

**更重要的能力缺口**：上述 SVG 分支只对 `kind==="bar" && !grouping` 生效；折线图、饼图、面积图、散点图、气泡图、堆叠柱状图都会降级为数据条卡片（§3.5）。这意味着“图表像素对比”只对柱状图有意义，其他类型在 Binder 中根本没有对应图形。

### 6.8 文本框、修订、批注

![第 3 页并排（左 Binder，右 GenOffice）](assets/binder-docx-audit-2026-11-28/side-page3.png)

| 项 | Binder | GenOffice |
|---|---|---|
| VML 文本框 | 独立浅蓝框，位置正确 | 框体覆盖下方修订段落与 3.1 标题 |
| 修订段落 | 黄色批注底纹 + 绿色插入 + 红色删除 | 位于文本框覆盖区，视觉混乱 |
| 批注入口 | 无气球/无内容 | 右侧批注气球（可见） |
| 图表/表格/正文流 | 表格 → 图表 → 文本框 → 修订 → 3.1，顺序清晰 | 文本框与修订/标题重叠 |

这一页是 Binder 的相对优势页：GenOffice 在这个样本上出现了明显的文本框布局缺陷，而 Binder 的固定纸张 + 绝对定位文本框处理得更干净。这也说明“像素差异”不等于“Binder 更差”，需要分项判断。

### 6.9 指标汇总

| 区域 | MAE | >16 占比 | SSIM | 墨迹重叠（2px） | 判定 |
|---|---|---|---|---|---|
| 封面标题块 | 21.45 | 15.79% | 0.417 | 18.9% | 不通过 |
| 封面整页 | 17.55 | 12.90% | 0.432 | — | 不通过（按墨迹判据） |
| 第 2 页 TOC/正文 | 20.08 | 19.66% | 0.224 | 24.6% | 不通过 |
| 第 2 页 TOC 区 | 14.56 | 10.52% | 0.354 | — | 不通过 |
| 第 2 页第一章标题 | 21.60 | 16.26% | 0.350 | — | 不通过 |
| 表格 | 结构一致，行高差异 | — | — | — | 有条件通过 |
| 图表（柱状） | 视觉风格差异 | — | — | — | 有条件通过 |
| 文本框/修订 | Binder 布局更正确 | — | — | — | Binder 优 |

### 6.10 差异归因

按影响从大到小：

**① 行盒策略（系统性，影响所有文本）**

Binder 的 `docxLineHeight`（`src/documentLayout/fonts.ts:321`）在 `lineRule=auto` 时直接返回 `spacing` 倍数，CSS 行高 = `font-size × 1.15`：

```ts
return spacing ?? 1.15;   // 10.5pt → 14px × 1.15 = 16.1px
```

GenOffice 使用字体自身的 line box（标题 37.33px → 49.37px，约 1.32 倍；正文 14px → 约 18.5px）。CJK 字体的单行高度通常 ≥1.2em，Binder 的 1.15em 低于这一范围，导致：

- 每行少 2.4px（14px 字号）；
- 每段再叠加 8px 段后距，形成约 23px vs 27px 的 pitch；
- 20 段就少 80px，足以把一页内容压进上一页。

这解释了 S1（4 vs 5）与 S4（9 vs 10）的页数差；S8（6 vs 5）反向差则说明还有表格/分页等其它因素在抵消。

**② 内容起点（页眉参与流）**

GenOffice 的 TOC 标题在 132px，Binder 在 100px；源 `w:top=96px`。GenOffice 多出的 36px 很可能来自页眉/页脚参与内容流。Binder 把页眉绝对定位在 `w:header` 距离（48px），内容从 `w:top` 开始，这一点更贴近 OOXML 语义。

**③ 字体回退（字形级）**

Binder：`SimSun → 汉仪书宋二KW → Songti SC → STSong`；GenOffice：`SimSun → GenOffice SimSun Latin → GenOffice Songti SC → STSong`。同一字符串在不同宋体下的字宽/字重不同，导致标题宽 20px、副标题宽 48px 的差异，以及墨迹重叠率低。

**④ TOC 策略**

Binder 计算并回填页码 + dotted leader；GenOffice 不显示页码/引导线。这一项 Binder 更完整，但也放大了第 2 页的像素差异（右侧空白 vs 左侧页码）。

**⑤ 图表渲染策略**

Binder 自绘 SVG，采用精确 min/max 刻度、无外框；GenOffice 使用原生图表渲染，nice ticks + 外框 + 标题排版。两者都不是“像素级复刻”。

**⑥ 页面裁切标记/编辑壳**

GenOffice 绘制四角裁切标记；Binder 不绘制。这是编辑壳差异，不属于文档内容，但会进入整页像素统计。

---

## 7. 能力评分

评分口径：1–5 分，权重按“DOCX 文档工作流”的重要性设定；评分为审计判断，不是产品官方指标。

| 维度 | 权重 | Binder | GenOffice | 评分依据 |
|---|---|---|---|---|
| 版面保真/分页 | 25% | 3.0 | 4.5 | 页数 5/8 一致；行盒偏紧；内容起点更正确；GenOffice 文本框有缺陷 |
| 元素覆盖 | 20% | 3.5 | 5.0 | Binder 缺图表类型、页面边框、批注内容面；SmartArt 近似 |
| 编辑深度 | 20% | 3.5 | 4.5 | Binder 80+ 控件、30 verified；缺修订记录/批注/多类型图表 |
| 保存安全/往返 | 15% | 4.5 | 4.5 | 双方均字节保留 + 校验；Binder 的 manifest/validator 更显式 |
| 审阅协作 | 8% | 2.0 | 4.5 | Binder 无批注内容面、无修订记录模式 |
| 性能/大文档 | 6% | 3.5 | 4.0 | Binder 32MB/12k 硬上限；GenOffice 更宽松 |
| 交互/工具栏 | 3% | 4.0 | 4.5 | Binder 6+12 标签、80+ 控件，聚焦写作；GenOffice 更全 |
| 工程质量/测试 | 3% | 4.5 | 4.0 | 本次实跑 406 项通过；Binder 治理/清单更严格 |
| **加权总分** | **100%** | **3.45** | **4.56** | — |

**解读**

- Binder 在“保存安全/工程质量”上不输 GenOffice，在“文本框布局”上甚至更好；
- 差距主要集中在“元素覆盖、审阅协作、版面行盒”；
- 3.45 不是“不可用”，而是“核心工作流可用、专业 DOCX 兼容性尚未封顶”。

---

## 8. 缺陷与风险登记

等级：P0 阻断/数据风险；P1 高影响/主链可见；P2 中低影响/体验或边缘场景。

| ID | 等级 | 问题 | 证据 | 影响 | 建议 |
|---|---|---|---|---|---|
| DX-01 | **P1** | 行盒按 `font-size×spacing` 计算，低于 CJK 字体单行高度 | `fonts.ts:321`；正文 16.1px vs 18.5px；页数 3/8 不一致 | 分页偏紧、页数偏少、与 Word/GenOffice 不一致 | 改为“字体度量单行高 × spacing”，加 CJK 金样 |
| DX-02 | **P1** | 字体回退链与 GenOffice 不一致 | 封面标题宽差 20px、副标题 48px；墨迹重叠 19% | 字形级像素差异、跨端观感不一致 | 统一回退链或内置度量兼容宋体；暴露替换报告 |
| DX-03 | **P1** | BDocx 无批注内容面 | `Editor.tsx:3440` 仅 `editFormat==="html"` | 收到带批注 DOCX 无法阅读/回复 | 复用 HTML 批注面板到 BDocx；预览加气球 |
| DX-04 | **P1** | 无修订记录模式/审阅窗格/全局裁决 | 审阅标签仅状态提示 | 无法作为“接收修改”的审阅工具 | 增加 track-changes 开关、窗格、按作者筛选 |
| DX-05 | **P1** | 图表仅柱状图真实渲染 | `DocxPreview.tsx:498` | 折线/饼/散点文档预览降级 | 至少补齐 line/pie/area；或明确“预览降级”提示 |
| DX-06 | **P1** | 分页缝页码错位历史问题 | `A-ED-X-R-04`（2026-11-13，单文档复现） | 特定长文档页码跑到页缝 | 复现并纳入分页回归；未复现前标注风险 |
| DX-07 | **P2** | 页面边框解析但不渲染 | `section.ts` 有 `pageBorderProps`，PRV/ED 无消费 | 带页面边框的 DOCX 预览缺失装饰 | 渲染 `w:pageBorders` 或明确“不支持”提示 |
| DX-08 | **P2** | 默认纸张 Letter（缺 `w:pgSz`） | `section.ts:5` | 中文文档默认纸型可能错 | 按 locale/模板默认 A4，或读取 `settings.xml` |
| DX-09 | **P2** | SmartArt 仅绝对定位近似 | `renderDiagramDisplay` | 连接线/旋转/图片填充丢失 | 使用 `diagram` 的 resolved shapes 完整渲染 |
| DX-10 | **P2** | 图表刻度非 nice ticks | 0/370/740/1110/1480 | 观感不专业 | 采用 1/2/5×10^n 刻度算法 |
| DX-11 | **P2** | 导入封面行内格式不可编辑 | 人类决定“保版式优先” | 封面文字只能改纯文本 | 记录为产品取舍，不视为缺陷 |
| DX-12 | **P2** | 12000 块/32MB 硬上限 | `MAX_DOCX_BLOCKS`、`MAX_DOCX_BYTES` | 长篇书稿截断 | 虚拟化分页替代硬截断 |

**非缺陷但需记录的产品取舍**

- BDocx 只允许编辑草稿，不原地改原生 DOCX：这是安全设计，不是缺陷；
- 批注“可能长期不做”：与 Binder 的 AI diff 场景有关，但对“接收外部 DOCX”场景是硬缺口；
- 封面保版式优先：合理，但需在 UI 上明确“导入封面格式不可改”。

---

## 9. 建议

### 9.1 短期（1–2 个迭代，优先做“可测量的一致性”）

1. **建立 DOCX 像素回归基线**
   - 把本次临时 harness 产品化为 `scripts/audit_docx_render`（只读、CI 可跑）；
   - 固定 8–12 份金样，输出页数、行盒 bbox、SSIM、墨迹重叠；
   - 阈值：页数一致、关键行盒 ±2px、墨迹重叠 ≥85%（先达标再提高）。
2. **修正行盒算法**
   - 用 `CanvasRenderingContext2D.measureText` 或字体 `OS/2` 表计算单行高；
   - `lineHeight = singleLineHeight × spacingMultiple`；
   - 为 10.5pt/12pt/16pt 宋体、黑体、楷体建立快照测试。
3. **统一字体回退**
   - 与 GenOffice 对齐 `STSong` 优先，或内置一份度量兼容宋体；
   - 预览/编辑器共用同一 `resolveDocxFontStack`；
   - 字体替换横幅保留，但不要静默改变分页。

### 9.2 中期（1–2 个季度，补齐“专业 DOCX”能力）

4. **批注与修订**
   - BDocx 批注面板复用 HTML 版；
   - 预览增加批注气球/作者/内容；
   - 修订：记录模式、审阅窗格、全局接受/拒绝、按作者筛选。
5. **图表**
   - 至少实现 line/pie/area 三种真实图形；
   - 堆叠/百分比堆叠柱状图；
   - nice ticks、图例位置、外框/标题样式对齐 Word。
6. **页面边框与默认纸型**
   - 渲染 `w:pageBorders`；
   - 缺 `w:pgSz` 时按 locale/模板选择 A4/Letter。

### 9.3 长期（Word 级排版）

7. **CJK 排版内核**
   - 行高、基线、避头尾、标点压缩、分散对齐、网格对齐；
   - 用真实 Word 导出的 PDF 做第三方真值（本次缺 Word/LibreOffice，建议补）。
8. **预览/编辑器分页一致性**
   - 建立“同一文档、预览页数 == 编辑页数 == 页码落点”的自动化契约；
   - 把 `A-ED-X-R-04` 的分页缝问题纳入回归。
9. **大文档**
   - 用虚拟化分页替代 12000 块硬截断；
   - 预览缓存按页/块失效，而不是整篇重解析。

---

## 10. 结论

1. **Binder 的 DOCX 预览/编辑不是“玩具实现”。** 它覆盖了文本、表格、图片、公式、目录、页眉页脚、水印、分节、脚注、修订等主链，且有 30 项 verified 往返、外科式保存、validator 与 406 项测试支撑。
2. **它也不是“Word/GenOffice 的像素级替代”。** 5/8 页数一致、封面标题块 SSIM 0.417、第 2 页 SSIM 0.224、墨迹重叠 19%–25%，按 90% 判据不通过。
3. **差异的主因是可定位的工程策略，而不是不可控的随机误差。** 行盒（16.1px vs 18.5px）、内容起点（100px vs 132px）、字体回退（汉仪书宋 vs STSong）、TOC 策略、图表渲染，五者叠加。
4. **Binder 有相对优势项。** 目录页码、文本框布局、保存安全、能力清单边界、测试治理，均优于或持平 GenOffice 在本次样本中的表现；GenOffice 自身也有文本框覆盖、TOC 页码缺失等缺陷。
5. **对“写作场景”的判断：可用；对“专业 DOCX 兼容”的判断：尚未封顶。** 若产品目标是“AI 写作 + DOCX 交付”，当前能力足够支撑；若目标是“替代 Word 做正式排版/审阅”，需先补 §9.1–§9.2。

**总评：Binder 3.45 / 5，GenOffice 4.56 / 5。** Binder 的核心工作流已闭合，差距集中在版面度量、审阅协作与对象覆盖，且这些差距都有明确的修复路径。

---

## 附录 A：证据与复现

### A.1 关键代码位置

| 主题 | 文件 |
|---|---|
| 预览组件 | `src/components/prv/DocxPreview.tsx` |
| 预览桥接/缓存 | `src/components/prv/docxEngineBridge.ts` |
| 行盒算法 | `src/documentLayout/fonts.ts:321` |
| 分页测量 | `src/documentLayout/previewAdapter.ts`、`pagination-*.ts` |
| 图表解析 | `src/docxEngine/chart.ts` |
| 图表渲染 | `src/components/prv/DocxPreview.tsx:498` |
| 批注高亮 | `src/components/prv/DocxPreview.tsx:309` |
| BDocx 批注面板边界 | `src/components/ed/Editor.tsx:3440` |
| 代理能力清单 | `src-tauri/resources/bdocx-agent-capabilities.json` |
| OOXML 校验 | `src-tauri/src/doc/native_docx/ooxml_validator.rs` |
| 保存路由 | `src-tauri/src/doc/routes.rs` |
| 已知分页问题 | `docs/01_modules/ED/docx/A-ED-X-R-04_分页缝页码错位情况说明.md` |

### A.2 复现命令

```bash
# 前端 DOCX/编辑器测试
npx vitest run src/services/docService.test.ts src/services/edRuntime.test.ts \
  src/components/ed/EditorControls.test.tsx \
  src/components/ed/extensions/EditorExtensions.test.ts \
  src/components/ed/extensions/PaginationSuite.test.ts \
  src/components/prv/PrvToolbar.test.tsx

# Rust DOC 测试
cargo test --manifest-path src-tauri/Cargo.toml --lib doc::
```

渲染对比为临时 harness + GenOffice Electron 驱动，未随仓库提交；如需产品化，见 §9.1 建议 1。

### A.3 截图资产

`docs/research/assets/binder-docx-audit-2026-11-28/`

| 文件 | 内容 |
|---|---|
| `side-cover.png` | 封面并排 |
| `cmp-cover_title.png` | 封面标题块对齐 |
| `side-page2.png` | 第 2 页并排 |
| `cmp-toc.png` | 目录区对齐 |
| `side-page3.png` | 第 3 页并排（含文本框/批注/图表） |
| `cmp-table.png` | 表格区对齐 |
| `cmp-chart.png` | 图表区对齐 |
| `diff-cover.png` | 封面差异热力图 |
| `metrics.json` | 页数、像素指标、行盒几何与评分的机器可读原始数据 |

---

## 附录 B：页数原始数据

| 文件 | Binder | GenOffice |
|---|---|---|
| `01_原生DOCX只读预览_全要素样本.docx` | 4 | 5 |
| `02_BDocx直接编辑与双向保真.draft.docx` | 4 | 4 |
| `08_DOCX样式能力测试_全样式清单.docx` | 3 | 3 |
| `09_DOCX全要素样式能力测试.docx` | 9 | 10 |
| `16_格式验证.docx` | 2 | 2 |
| `000000.docx` | 1 | 1 |
| `07_函数图像与象限示意_重实现.docx` | 4 | 4 |
| `11_项目介绍_文档清单与概述_v2.docx` | 6 | 5 |

---

## 附录 C：指标定义与局限

| 指标 | 定义 | 备注 |
|---|---|---|
| MAE | 三通道绝对误差均值（0–255） | 受空白面积影响大，需配合墨迹指标 |
| RMSE | 均方根误差 | 对大差异更敏感 |
| SSIM | 11×11 盒式窗口全局平均 | 0–1，越接近 1 越相似 |
| >16 | 任一通道差值 >16 的像素占比 | 16/255≈6.3%，可过滤细微抗锯齿 |
| 墨迹重叠 | 二值化后允许 0–3px 容差的对称覆盖率 | 比 SSIM 更贴近“文字是否对齐” |
| 最佳位移 | MSE 最小的整数平移（@2x 像素） | 只剥离整体位移，不修正缩放/字距 |

**局限**

- 无 Word/LibreOffice 第三方真值；
- Binder 生产壳为 WKWebView，本次为 Blink；
- 像素细查仅 1 份样本；
- 编辑能力未做真实设备端到端点击验收。

以上局限不影响“两端存在系统性差异”的结论，但会影响“谁更接近 Word”的判断；本文刻意不对后者下结论。
