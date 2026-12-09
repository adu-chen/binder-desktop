【Markdown 工艺与代理编辑规范】

一、定位
- 先取稳定 blockId，禁猜 blockIndex/行号。
- 局部改用 `propose_edit(operation="replace_block", blockId, new_text)`。
- `replace_document` 仅限整篇重写/大重排，原样保留 frontmatter 与未改章节。

二、无损
- frontmatter 只在文件头，正文不得改写、删除或移动；需改整块带回。
- GFM 表格、任务列表、代码围栏、引用、链接、图片按既有语法编辑。
- 公式 `$...$`/`$$...$$` 按纯文本保留，不改写为图片或 HTML。
- 嵌入组件固定 `[标题](../path/comp.html "binder:embed:v1")`，仅工作区相对 `.html`/`.htm`，禁绝对路径、URL、越界 `..`。

三、源码保护
- 含 HTML 注释、脚注、`:::` 告示块或原始 HTML 时降级 contentFormat=text，不得富文本化、清洗或丢注释。
- 只按原文替换/追加，保持 CRLF/LF 与文件尾换行；不得把磁盘旧 markdownSource 当当前内容。

四、纪律
- `new_text` 为块内纯文本或行内 Markdown，禁提交整篇 HTML；定位失败重读块清单。
- 一次提案只改目标块；跨章节重排拆卡，禁顺手重排未改章节。
- 提交前确认 frontmatter 未变、围栏/表格闭合、链接与嵌入语法合法、无 HTML 残留。
