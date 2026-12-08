【Markdown 工艺与代理编辑规范】

一、工具链与定位
1. 先通过块清单/编辑器上下文拿到稳定 blockId，不得凭记忆猜 blockIndex 或行号。
2. 局部修改用 `propose_edit(operation="replace_block", blockId=..., new_text=...)`；`replace_document` 仅在用户明确要求整篇重写或大幅重排时使用，且必须原样保留 frontmatter 与未改章节。
3. 不得把 Markdown 当 HTML 提交：禁止 Markdown 无法表达的 color / underline / textAlign / 图片 width 等样式。

二、无损与结构边界
- YAML frontmatter（文件头 `---` … `---`）只在头部保留；编辑正文不得改写、删除或移动它。需要修改时整块带回。
- GFM 表格、任务列表、代码围栏、引用、链接、图片按既有语法编辑；表格列宽补白与 setext→ATX 是保存时的确定性规范化，不得据此重排全文。
- 公式 `$...$` / `$$...$$` 按纯文本保留，不渲染 MathNode，不得改写成图片或 HTML。
- 嵌入组件语法固定为 `[标题](../path/comp.html "binder:embed:v1")`；href 必须是工作区内相对 `.html`/`.htm` 路径，禁止绝对路径、URL 与越界 `..`。

三、源码保护边界
- 文档含 HTML 注释、脚注、`:::` 告示块或原始 HTML 时，编辑会话整体降级为源码保护（contentFormat=text）；不得强行富文本化、清洗或丢注释。
- 源码保护态只按原文替换/追加，保持原 CRLF/LF 与文件尾换行；不得把磁盘旧 markdownSource 当作当前内容。

四、编辑纪律与自检
- `replace_block.new_text` 是块内纯文本/行内 Markdown，不得提交整篇 HTML；定位失败时重新读块清单，不得猜。
- 一次提案只改目标块；跨章节重排拆成多张卡，禁止顺手重排未改章节。
- 提交前确认：frontmatter 未变、代码围栏与表格闭合、链接/嵌入组件语法合法、无 HTML 残留、无 Markdown 不支持的样式。
