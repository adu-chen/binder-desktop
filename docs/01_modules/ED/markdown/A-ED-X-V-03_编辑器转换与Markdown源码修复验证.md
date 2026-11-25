---
文档编号：ED-X-V-03
文档状态：A
负责模块：ED
文档职责：记录 2026-11-13 对 HTML 导出/互转、Markdown 源码/富文本切换缺陷与 TXT/源码工具栏收起策略的真实构建修复验证
上游约束：A-ED-X-D-01_编辑器工具栏与状态栏决策.md、A-ED-X-R-03_编辑器工具栏功能与兼容性清单.md、A-PRV-M-D-01_预览输出功能需求描述.md、A-PRV-M-T-01_预览输出技术设计.md
直接承接：VAL-ED-CONVERSION-SOURCE-01；修复验证 VAL-ED-TOOLBAR-REALBUILD-01 / VAL-ED-MULTIFORMAT-REALBUILD-01 暴露的问题
使用边界：只记录本轮实际构建的修复与观察；PDF 输出为系统打印“存储为 PDF”，不是应用直接生成 PDF 文件；不替代 HTML head/script 保真和原生打印人工验收
变更要求：实现、转换矩阵、PDF 输出方式或源码行为变化时同步更新；未执行项保持“未验证”
---

# 编辑器转换与 Markdown 源码修复验证

## §1 结论

| 字段 | 结果 |
|---|---|
| validation_id | `VAL-ED-CONVERSION-SOURCE-01` |
| 修复 1 | Markdown 源码视图优先显示磁盘原文；受保护源码自动进入源码视图；源码→富文本成功才切换，失败保留源码并提示 |
| 修复 2 | 源码/TXT 的稀疏审阅工具默认收起，顶栏“工具”展开；源码另提供“富文本”直达开关 |
| 修复 3 | HTML 工具栏出现导出菜单：DOCX / Markdown / TXT / PDF；DOCX/HTML/Markdown/TXT 以 DOCX 为保真中介互转 |
| 修复 4 | HTML 全文档先取 `<body>` 片段再转 DOCX，修复 HTML→Markdown/TXT 被压成一段纯文字的问题 |
| PDF | 菜单显示“输出 PDF（系统打印）”；打开系统打印，由用户选择“存储为 PDF”；**不是直接落盘 PDF 文件** |
| 裁决 | **`PASS_WITH_EXCEPTIONS`**：请求的工具栏/源码/互转修复通过；PDF 直出文件和 HTML head/script 保真仍为限制 |

## §2 根因与修复

### 2.1 Markdown 源码“代码符号与正文混合”

根因有两层：

1. `inspectMarkdownSource` 对整段 Markdown 做 HTML/comment 正则；代码围栏中的 `<div>` 示例被误判为 `embedded_html`，整篇文档进入 `sourceProtected`。
2. 受保护源码在富文本视图中按普通段落装载，源码符号因此以正文形式出现；此时再从 ProseMirror 反向序列化，只能得到转义/混合的伪 Markdown。

修复：

- `inspectMarkdownSource` 先剔除 fenced code / inline code，再检查注释、脚注、admonition、内嵌 HTML。
- `edStore` 保存 `markdownSource`；源码视图在 `contentFormat=text` 时直接展示磁盘原文。
- 源码视图进入顺序改为：磁盘原文优先；普通结构化文档才序列化 ProseMirror。
- 含不支持语法的 Markdown 打开后自动进入源码视图；点击“富文本”失败时保留源码，显示 `editor-source-error`，不渲染混合态。
- 源码保存时若解析失败，按 `contentFormat=text` 保存原文，避免“源码改完无法保存”。
- 从源码切回富文本成功时同步 `contentFormat=html`，避免后续保存走错文本路径。

### 2.2 工具栏收起

- 源码/TXT 默认不再常驻一整条功能带；顶栏显示“工具”，展开后才出现查找/跳转/统计。
- 源码模式顶栏直接显示“富文本”，不必先展开工具再切换。
- 普通 Markdown 富文本不受影响；DOCX 五标签与预览工具栏不变。

## §3 真实构建验证

| 项 | 值 |
|---|---|
| 时间 | 2026-11-13 06:30（America/Mexico_City） |
| 系统 | macOS 27.2（26B123），arm64 |
| 构建 | `npm run tauri build -- --debug`；`.app` 成功，DMG 打包脚本仍失败 |
| 验证 workspace | 临时 `.validation-workspace3`：普通 MD、受保护 MD、HTML、TXT、DOCX |
| 应用 | `src-tauri/target/debug/bundle/macos/Binder.app`，真实 WKWebView + Rust IPC |
| 方法 | 真实应用窗口 + 临时 DOM 驱动脚本；不 mock 编辑器/预览/后端；验证后清理 |

### 3.1 Markdown

| 检查项 | 实测 |
|---|---|
| 普通 MD 富文本 | `源码验证.md` 有 h1，状态 `MD`；不是 sourceProtected |
| 进入源码 | textarea 出现；工具带隐藏；值为标准 Markdown，以 `# 源码验证` 开头，含正常 fenced code |
| 返回富文本 | textarea 消失，h1 恢复，无视觉混合 |
| 受保护 MD | 自动进入源码视图；显示 front matter、正文与 `<!-- -->` 原文 |
| 受保护 MD 点击富文本 | 仍保持 textarea；显示“当前源码含富文本模式暂不能承载的语法”错误，不混排 |

![受保护 Markdown 自动进入源码视图](../../../40_validation/assets/2026-11-13-source-conversion/markdown-protected-source.jpg)

![普通 Markdown 富文本](../../../40_validation/assets/2026-11-13-source-conversion/markdown-rich.jpg)

### 3.2 HTML 导出/转换

HTML 工具栏导出菜单实测出现：

`导出为 DOCX` / `导出为 MD` / `导出为 TXT` / `输出 PDF（系统打印）`

真实执行 HTML→Markdown、HTML→TXT 并检查落盘内容：

- HTML→MD：保留 `# HTML 转换验证` 标题、正文与 `- 项目一` 列表；
- HTML→TXT：保留标题、正文与项目文字，不夹杂 HTML 标签；
- HTML→DOCX、DOCX→HTML/MD/TXT、MD/TXT→DOCX/HTML 等组合由 Rust `prv.export` 矩阵测试覆盖。

![HTML 导出菜单](../../../40_validation/assets/2026-11-13-source-conversion/html-export-menu.jpg)

产物：

- [HTML→Markdown 输出](../../../40_validation/assets/2026-11-13-source-conversion/html-to-md.md)
- [HTML→TXT 输出](../../../40_validation/assets/2026-11-13-source-conversion/html-to-txt.txt)

### 3.3 TXT 与源码工具收起

- TXT 打开后无第二条功能带；顶栏“纯文本模式” + “工具”。
- 点击“工具”后出现查找/跳转/字数统计 3 个审阅菜单。
- Markdown 源码同样默认无第二条功能带；顶栏保留“富文本”。

## §4 转换实现与边界

### 4.1 已实现矩阵

| 源 \ 目标 | DOCX | HTML | Markdown | TXT | PDF |
|---|---:|---:|---:|---:|---:|
| DOCX | — | 是 | 是 | 是 | 系统打印 |
| HTML | 是 | — | 是 | 是 | 系统打印 |
| Markdown | 是 | 是 | — | 是 | 系统打印 |
| TXT | 是 | 是 | 是 | — | 系统打印 |

- 互转以 DOCX 为保真中介；HTML 源先提取 `<body>`，避免 `doctype/head/title` 被压成单段文本。
- PDF 通过 `window.print()` 打开系统打印；用户选择“存储为 PDF”。应用不会自动写 `*.pdf` 文件。
- 预览工具栏仍不承担导出/打印；转换入口在编辑工具栏/文件操作，不在预览。

### 4.2 仍未解决

| 项 | 状态 |
|---|---|
| PDF 直接落盘 | **未实现**：当前为系统打印存储；需独立的原生 PDF 生成链 |
| HTML `<head>/<script>/<style>` 保真 | **P0 未解决**：转换只取正文；脚本/样式头不保留 |
| HTML→DOCX 复杂 CSS/布局 | 仅保证正文结构；复杂样式不承诺 |
| 原生打印实际输出 | 未点击系统打印，也未核对 PDF 文件 |
| Markdown 受保护语法 | 不能切富文本是明确限制；保持源码可编辑/保存 |

## §4.3 自动化回归

- `npm test`：**728/728** 通过。
- `npm run build`：通过。
- `cargo test --manifest-path src-tauri/Cargo.toml`：**541 + 5 + 4** 通过。
- `npm run test:related -- --files <changed>`：exit 0；前端 728、Rust 541 + 5 + 4、governance audit 0 findings。
- `governance:audit`：exit 0。
- 注：`.app` 由 `tauri build --debug` 生成成功；DMG 的 `bundle_dmg.sh` 仍失败，未完成签名/公证。

## §5 裁决

- 对本次修复：**`PASS_WITH_EXCEPTIONS`**。
- 已确认：Markdown 源码正常、双向切换可用、受保护源码不再混排；HTML 工具栏有导出/转换；HTML→MD/TXT 内容结构正确；源码/TXT 工具默认收起且可展开。
- 未确认：PDF 直接生成文件、HTML head/script 保真、原生打印链路；这些不因本轮通过而消失。

## 变更记录

| 日期 | 版本 | 变更内容 |
|---|---|---|
| 2026-11-13 | v1.0 | 首次修复验证：Markdown 源码根因与双向切换、源码/TXT 工具收起、HTML 导出菜单与 HTML→MD/TXT 实测、DOCX/HTML/MD/TXT 互转矩阵；记录 PDF 系统打印与 head/script 限制。 |
