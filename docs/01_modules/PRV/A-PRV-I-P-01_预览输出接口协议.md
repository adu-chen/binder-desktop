---
文档编号：PRV-I-P-01
文档状态：A
负责模块：PRV
文档职责：PRV 预览与输出模块级接口协议——多格式预览 command（PDF/原生docx/pptx/Excel/音视频）、打印、导出
上游约束：A-SYS-I-P-02_IPC协议.md（骨架）、A-PRV-M-T-01_预览输出技术设计.md（BR-PRV-* 规则、PRV-VIEW、只读硬边界、管线归属决策）、A-DOC-I-P-01（DOC 转换与 calamine 表格数据读取能力）、A-WS-I-P-01（文件读取/导出落点）、ADU.md
直接承接：实现期 PRV command 注册；原生 docx/pptx/Excel/PDF 原生预览与旧格式指引；音视频系统解码；导出经 WS
使用边界：声明语义级签名；文档转换归 DOC（消费不重复）；文件经 WS；不新增注册项；只读硬边界（无编辑入口）；无状态机（豁免成立）
变更要求：只读边界变更涉 v1 冻结须 APC 授权；管线归属变更复核 DOC
治理成熟度：draft
---

# Binder 预览输出接口协议（PRV · L2 接口层）

## §1 文档定位

```
A-SYS-I-P-02（骨架）→ 本文（PRV 预览/打印/导出接口）→ 实现 + @GOV(追溯 A-PRV-M-T-01)
PDF 预览 → prv.preview；原生 docx/pptx 预览 → prv.media_src + 前端原生解析；Excel 表格 → prv.table_data（经 DOC calamine）；旧格式 doc/ppt → prv.open_external；音视频 → 系统解码；导出落点 → WS
```

## §2 接口清单（PRV-VIEW / BR-PRV-DATA-001/002）

| command | 参数（语义） | 结果 | 特有错误 | 归属 |
|---|---|---|---|---|
| `prv.preview`（PDF 预览入口） | relPath（.pdf） | 目标 PDF 文件绝对路径 + 逐文件 asset 协议授权（iframe 直接加载 asset URL；仅处理 .pdf，其余返回 PRV_UNSUPPORTED，2026-11-06 移除 LibreOffice） | `PRV_UNSUPPORTED` / `PRV_SCOPE_FAILED` / `PRV_IO_ERROR`；不支持格式→明确提示（不静默空白） | BR-PRV-DATA-002（管线归属决策）；**只读无编辑交互** |
| `prv.print` | DocRef 或预览句柄 | 打印任务（系统打印服务，支持系统打印转 PDF） | — | BR-PRV-DATA-001（编辑文档打印分页呈现归 ED） |
| `prv.export` | DocRef、目标格式（md/docx）、落点（workspace 内） | 导出文件（仅支持纯 Rust DOC 导出引擎承接的 `md/txt → docx` 与 `docx → md`；零 Pandoc 调用；PDF 导出收敛至系统打印，拒绝 pdf 及旧二进制 `.doc`/`.ppt` 导出） | 越界落点拒绝（X-FORBID-004）；格式不支持（PRV_EXPORT_FAILED） | BR-PRV-DATA-002 |
| `prv.media_src` | relPath（音视频 / 原生 `.docx` / `.pptx`） | 单文件 asset 协议授权 + 绝对路径（音视频流式播放不进内存；原生 `.docx` 与 `.pptx` 前端通过受控 asset URL 读取二进制 Buffer 交由前端原生引擎 `src/docxEngine/` 与 `src/components/prv/pptx-parser/` 驱动的 `DocxPreview` / `PptxPreview` 纯原生解析呈现） | PRV_NOT_FOUND / PRV_SCOPE_FAILED | BR-PRV-DATA-002（既有实现补登记，2026-07-03；2026-11-06 扩展承载原生 docx/pptx 只读预览字节流读取，X-FORBID-004 守界） |
| `prv.table_data` | relPath（xlsx/xls） | {sheets:[{name,rows}], truncated} 结构化表格数据（值投影，超限截断明示） | PRV_TABLE_PARSE_FAIL / PRV_NOT_FOUND | 表格式预览（2026-07-03 #1，BR-PRV-DATA-001 只读；解析经 DOC calamine，X-SEQ-004；csv/tsv 文本由前端解析不经此） |
| `prv.open_external` | relPath（workspace 内文件） | {opened:true}——以系统默认应用打开（只读查看不写回，承接旧二进制 .doc/.ppt 本地打开） | PRV_NOT_FOUND / PRV_OPEN_FAILED | 本地打开（2026-08-05，BR-PRV-DATA-002 只读边界 + X-FORBID-004 守界） |

> **全产品无 Excel/PPT 编辑入口**（BR-PRV-DATA-001，v1 冻结 G4/G5 强制核验）；preview 不产生
> 文档模型变更与脏态；预览/打印/导出离线可用（REQ-CORE-009）。

## §3 测试与验收

- preview 只读无编辑交互（Excel/PPT 无编辑入口，静态+交互核验）；原生 docx/pptx 前端原生呈现、
  Excel 经 calamine 呈现、音视频系统解码、失败态与旧格式明确提示不空白；print 系统服务；export 落 workspace 内（越界拒绝）；断网全链
  可用；与 DOC G5 联调。

## §4 债务

- 音视频支持格式清单随系统解码能力实现期界定（PRV-02）；导出格式清单与打印管线（PRV-03，PDF 导出已收敛至系统打印服务）。
- ~~预览缓存策略延实现期（引入缓存编排则建机复核，PRV-04）~~ → **已兑现（2026-08-05，
  PRV-PREVIEW-OPT-01）**：`prv.preview` 改为 PDF 落盘缓存（app_data_dir/preview-cache，键=路径+size+mtime）+
  逐文件 asset 授权；缓存编排的状态机豁免复核记录于 A-PRV-M-T-01 §5。
- **外部转换器彻底切除与格式收敛（DOC-PRV-LO-REMOVAL-01 + DOCX-NATIVE-ALIGNMENT-01）**：LibreOffice 与 Pandoc 均彻底退出实现与协议；`prv.preview` 仅处理纯 `.pdf` 预览；`prv.export` 由纯 Rust DOC 导出引擎承接 `md/txt ↔ docx`，导出 PDF 收敛为系统打印转 PDF。

## 原生 DOCX 页面结果合同（2026-11-10）

DocxPreview 的 ready 回调以资源就绪、测量及共享规划完成为准，解析完成不等同于页面稳定。字体或图片失败、测量异常进入明确 error；不复用旧分页结果。每页以固定纸张坐标呈现正文片段和页眉页脚变体，缩放只变换页面容器。

文件缓存先校验来源字节，按授权绝对来源及内容摘要隔离；路径失效清理所有对应入口。页面结果不跨文档复用。正文片段只物化所属行带，表格续页重复表头另行呈现。

## 变更记录

| 日期 | 版本 | 变更内容 |
|------|------|---------|
| 2026-06-12 | v1.0 | 初版（实现前置件）：PRV 接口协议——preview（docx/Excel/PPT 经 DOC、音视频系统解码、失败态明确、只读无编辑）/print/export（落 workspace 内）；全产品无 Excel/PPT 编辑入口断言；零新增注册项；债务（音视频格式/导出清单/缓存策略延后） |
| 2026-07-03 | v1.1 | §2 补登记 prv.media_src（既有实现文档滞后）+ 新增 prv.table_data（表格式预览，兑现 A-PRV-M-T-01 §9 另议管线：xlsx/xls → 结构化 sheet 数据只读值投影、超限明示；csv/tsv 文本格式前端解析不经 command） |
| 2026-07-21 | v1.2 | 审计修正：删除对 `doc.render_preview` 的公开调用表述，明确 `prv.preview` 是唯一公开入口；PI-DOC-03 完成后 DOC 工具、headless、字体覆盖和转换错误均以可识别失败态向调用方呈现。 |
| 2026-08-05 | v1.3 | PRV-PREVIEW-OPT-01：`prv.preview` 结果改为缓存 PDF 绝对路径 + asset 授权（iframe 直接加载，不再字节回传）；新增 `prv.open_external`（系统默认应用打开，只读不写回，X-FORBID-004 守界）；§4 兑现 PRV-04 缓存债务。 |
| 2026-11-06 | v1.4 | PRV-PPTX-NATIVE-PREVIEW-01 / PRV-DOCX-NATIVE-PREVIEW-01：`prv.media_src` 扩展承载 workspace 内原生 `.docx` 与 `.pptx` 的单文件 asset 授权与字节流读取，供前端 `DocxPreview` 与 `PptxPreview` 零 LibreOffice 原生只读预览消费。 |
| 2026-11-06 | v1.5 | DOC-PRV-LO-REMOVAL-01：全面切除 LibreOffice 依赖；`prv.preview` 收敛为纯 PDF 预览；`prv.export` 移除 `office→pdf` 转换，收敛为 Pandoc md/docx 双向互转并显式拒绝旧二进制格式，导出 PDF 统一由系统打印（Print-to-PDF）承接；`.doc`/`.ppt` 旧二进制格式声明不受内置支持并指引本地打开。 |
| 2026-11-09 | v1.6 | DOCX-NATIVE-ALIGNMENT-01：`prv.export` 从 Pandoc 切换为纯 Rust DOC 导出引擎；`prv.media_src` 原生预览渲染引擎锚定仓内前端原生 OOXML 解析与分页引擎。 |

| 2026-11-10 | layout-v1 | 同步经人类确认的页面语义、来源映射和布局失败接口 |
