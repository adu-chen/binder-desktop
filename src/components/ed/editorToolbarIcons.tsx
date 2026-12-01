/**
 * 编辑器工具栏统一图标集（ED-TOOLBAR-RIBBON-01 · 方案 A 紧凑双排图标 Ribbon）。
 * 全部使用 24×24 viewBox、1.65px 线性圆角描边；小按钮 15px、大按钮 20px。
 * 只做视觉符号，不承载业务语义；点击语义由调用方定义。
 */
export type ToolIconName =
  // 顶部 Chrome 与剪贴板
  | "save" | "export" | "print" | "openExternal" | "folder" | "undo" | "redo" | "paste" | "cut" | "copy" | "painter"
  // 字体与字符格式
  | "fontUp" | "fontDown" | "bold" | "italic" | "underline" | "strike"
  | "superscript" | "subscript" | "fontColor" | "highlight" | "case" | "code" | "clear"
  // 段落与对齐
  | "bullets" | "numbering" | "outdent" | "indent" | "firstIndent"
  | "alignLeft" | "alignCenter" | "alignRight" | "alignJustify" | "alignDistributed"
  | "lineSpacing" | "spacing" | "shading" | "border"
  | "quote" | "codeBlock" | "hrLine" | "listMoveLeft" | "listMoveRight"
  // 插入对象
  | "link" | "image" | "table" | "pageBreak" | "blankPage" | "cover" | "callout" | "textBox"
  | "shapes" | "chart" | "fnPlot" | "toc" | "caption" | "footnote" | "endnote"
  | "citation" | "bibliography" | "date" | "formula" | "symbol" | "field"
  // 页面设置与页眉页脚
  | "paper" | "portrait" | "landscape" | "margins" | "columns" | "theme" | "pageColor" | "watermark"
  | "header" | "footer" | "headerFooter" | "pageNumber" | "firstPage" | "evenPages"
  // 审阅与视图
  | "check" | "comment" | "commentNew" | "lock" | "unlock" | "close"
  | "pageView" | "focus" | "read" | "ruler" | "grid" | "marks" | "moon" | "source"
  | "zoomIn" | "zoomOut" | "zoomActual" | "fit" | "find" | "jump" | "stats"
  | "pagePrev" | "pageNext" | "pin" | "more" | "chevronDown"
  // 动态上下文：表格
  | "tableSelectAll" | "tableHeaderRow" | "tableHeaderCol" | "tableRepeatHeader" | "tableBandedRows"
  | "selectRow" | "selectCol" | "sortAsc" | "sortDesc"
  | "rowAbove" | "rowBelow" | "colLeft" | "colRight"
  | "delRow" | "delCol" | "trash"
  | "mergeCells" | "splitCell" | "distributeCols"
  | "vAlignTop" | "vAlignMiddle" | "vAlignBottom"
  | "borderGrid" | "borderThreeLine" | "borderNone"
  // 动态上下文：图片与形状
  | "replaceImage" | "wrapText" | "rotateLeft" | "rotateRight"
  | "flipH" | "flipV" | "crop" | "resetSize" | "fillColor" | "strokeColor" | "strokeWeight"
  // 演示文稿（BPptx）专属图标
  | "slideNew" | "slideDuplicate" | "play" | "presenter" | "layers" | "notes"
  | "transition" | "sparkle" | "bringFront" | "sendBack" | "outline";

const PATHS: Record<ToolIconName, string> = {
  // 顶部 Chrome 与剪贴板
  save: '<path d="M5 4h11l3 3v13H5z"/><path d="M8 4v5h7V4"/><path d="M8 20v-6h8v6"/>',
  export: '<path d="M12 15V4"/><path d="m7.5 8.5 4.5-4.5 4.5 4.5"/><path d="M4 15v5h16v-5"/>',
  print: '<path d="M7 8V3h10v5"/><rect x="4" y="8" width="16" height="8" rx="1.5"/><path d="M7 14h10v7H7z"/><circle cx="8" cy="11" r=".7" fill="currentColor" stroke="none"/>',
  openExternal: '<path d="M14 4h6v6"/><path d="M10 14 20 4"/><path d="M18 13v5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h5"/>',
  folder: '<path d="M3.5 6.5A1.5 1.5 0 0 1 5 5h4.5l2 2H19a1.5 1.5 0 0 1 1.5 1.5v9A1.5 1.5 0 0 1 19 19H5a1.5 1.5 0 0 1-1.5-1.5v-11z"/>',
  undo: '<path d="m9 7-5 5 5 5"/><path d="M5 12h8a6 6 0 0 1 6 6v1"/>',
  redo: '<path d="m15 7 5 5-5 5"/><path d="M19 12h-8a6 6 0 0 0-6 6v1"/>',
  paste: '<rect x="6" y="5" width="12" height="16" rx="1.5"/><path d="M9 5V3.5h6V5"/><path d="M9.5 11h5M9.5 15h5"/>',
  cut: '<circle cx="6.5" cy="17.5" r="2.5"/><circle cx="17.5" cy="17.5" r="2.5"/><path d="M8.5 15.5 17 5M15.5 15.5 7 5"/>',
  copy: '<rect x="8" y="8" width="11" height="12" rx="1.5"/><path d="M16 8V5.5A1.5 1.5 0 0 0 14.5 4h-8A1.5 1.5 0 0 0 5 5.5v9A1.5 1.5 0 0 0 6.5 16H8"/>',
  painter: '<rect x="4" y="4" width="14" height="5" rx="1"/><path d="M18 6.5h2V11h-8v3"/><rect x="10" y="14" width="4" height="6" rx=".8"/>',

  // 字体与字符格式
  fontUp: '<path d="M4 18 9 6l5 12M6 14h6"/><path d="M18 8v6M15 11h6"/>',
  fontDown: '<path d="M4 18 9 6l5 12M6 14h6"/><path d="M15 11h6"/>',
  bold: '<path d="M7 5h5.5a3.5 3.5 0 0 1 0 7H7zM7 12h6.5a3.5 3.5 0 0 1 0 7H7z"/>',
  italic: '<path d="M10 5h7M7 19h7M14 5l-4 14"/>',
  underline: '<path d="M7 4v7a5 5 0 0 0 10 0V4M5 20h14"/>',
  strike: '<path d="M4 12h16M8.5 7.5c.8-2 6.5-2.2 7.5.5M8.5 16.5c.8 2 6.5 2.2 7.5-.5"/>',
  superscript: '<path d="M4 18 10 8M10 18 4 8"/><path d="M15 7h4v3h-4v3h4"/>',
  subscript: '<path d="M4 17 10 7M10 17 4 7"/><path d="M15 14h4v3h-4v3h4"/>',
  fontColor: '<path d="M6.5 17 12 4.5 17.5 17M8.5 13h7"/>',
  highlight: '<path d="m6 15 8-9 4 4-8 9H6v-4z"/><path d="M4 20h16"/>',
  case: '<path d="M3.5 17 7.5 6l4 11M5 13.5h5"/><path d="M14.5 17l2.5-7 2.5 7M15.3 14.5h3.4"/>',
  code: '<path d="m9 8-4 4 4 4M15 8l4 4-4 4"/>',
  clear: '<path d="m5 15 9-9 5 5-7 7H7l-2-3z"/><path d="M11 19h9"/>',

  // 段落与对齐
  bullets: '<circle cx="5" cy="7" r="1.2" fill="currentColor" stroke="none"/><circle cx="5" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="5" cy="17" r="1.2" fill="currentColor" stroke="none"/><path d="M9 7h11M9 12h11M9 17h11"/>',
  numbering: '<path d="M4.5 6h1.5v4M4 14.5c.8-.8 2.2-.5 2.2.5 0 1-2.2 2-2.2 2.5h2.5"/><path d="M10 7h10M10 12h10M10 17h10"/>',
  outdent: '<path d="M4 6h16M10 12h10M10 18h10"/><path d="m6 9.5-3 2.5 3 2.5"/>',
  indent: '<path d="M4 6h16M10 12h10M10 18h10"/><path d="m3 9.5 3 2.5-3 2.5"/>',
  firstIndent: '<path d="M10 6h10M4 12h16M4 18h16"/><path d="m4 4.5 2.5 2L4 8.5"/>',
  alignLeft: '<path d="M4 6h16M4 10h10M4 14h14M4 18h8"/>',
  alignCenter: '<path d="M4 6h16M7 10h10M5 14h14M8 18h8"/>',
  alignRight: '<path d="M4 6h16M10 10h10M6 14h14M12 18h8"/>',
  alignJustify: '<path d="M4 6h16M4 10h16M4 14h16M4 18h16"/>',
  alignDistributed: '<path d="M4 6h16M4 10h16M4 14h16M4 18h4M10 18h4M16 18h4"/>',
  lineSpacing: '<path d="M6 5v14M4 7l2-2 2 2M4 17l2 2 2-2M12 7h8M12 12h8M12 17h8"/>',
  spacing: '<path d="M4 4h16M4 20h16"/><path d="M12 8v8M9.5 10.5 12 8l2.5 2.5M9.5 13.5 12 16l2.5-2.5"/>',
  shading: '<path d="m4 13 7-7 6 6-7 7-6-6z"/><path d="M19 15c0 2-1.5 3.5-1.5 3.5S16 17 16 15a1.5 1.5 0 0 1 3 0z" fill="currentColor" stroke="none"/>',
  border: '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M4 12h16M12 4v16"/>',
  quote: '<path d="M6 10h4v5H5v-4c0-2.5 1.5-4 3.5-4.5M15 10h4v5h-5v-4c0-2.5 1.5-4 3.5-4.5"/>',
  codeBlock: '<rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="m9 10-2.5 2 2.5 2M15 10l2.5 2-2.5 2M12.5 9l-1 6"/>',
  hrLine: '<path d="M4 12h16"/><path d="M7 7h10M7 17h10" opacity=".35"/>',
  listMoveLeft: '<path d="M4 6h16M4 12h10M4 18h16"/><path d="m18 10-2.5 2 2.5 2"/>',
  listMoveRight: '<path d="M4 6h16M10 12h10M4 18h16"/><path d="m16 10 2.5 2-2.5 2"/>',

  // 插入对象
  link: '<path d="M10 14a3.5 3.5 0 0 0 5 0l3-3a3.5 3.5 0 0 0-5-5l-1.5 1.5"/><path d="M14 10a3.5 3.5 0 0 0-5 0l-3 3a3.5 3.5 0 0 0 5 5l1.5-1.5"/>',
  image: '<rect x="3.5" y="4.5" width="17" height="15" rx="1.5"/><circle cx="8.5" cy="9" r="1.4"/><path d="m4.5 17.5 4.5-4.5 3.5 3.5 2.5-2.5 4.5 3.5"/>',
  table: '<rect x="4" y="4" width="16" height="16" rx="1.5"/><path d="M4 9.5h16M4 14.5h16M9.5 4v16M14.5 4v16"/>',
  pageBreak: '<path d="M6 3h12v5H6zM6 16h12v5H6z"/><path d="M3 12h18" stroke-dasharray="2.5 2"/>',
  blankPage: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>',
  cover: '<rect x="5" y="3" width="14" height="18" rx="1.5"/><path d="M8 8h8M8 12h5"/><rect x="8" y="15" width="8" height="3" rx=".5" opacity=".4"/>',
  callout: '<rect x="4" y="5" width="16" height="14" rx="2"/><path d="M4 5v14" stroke-width="2.6"/><path d="M9 10h7M9 14h5"/>',
  textBox: '<rect x="4" y="5" width="16" height="14" rx="1.5" stroke-dasharray="3 1.5"/><path d="M8 9h8M12 9v7"/>',
  shapes: '<circle cx="8.5" cy="8.5" r="4"/><rect x="12" y="12" width="8" height="8" rx="1"/><path d="M16 4l4 6h-8z" opacity=".7"/>',
  chart: '<path d="M4 20h16"/><rect x="6" y="12" width="3" height="8" rx=".5"/><rect x="11" y="7" width="3" height="13" rx=".5"/><rect x="16" y="10" width="3" height="10" rx=".5"/>',
  fnPlot: '<path d="M4 19h16M5 4v16"/><path d="M6 16c2-7 4-9 6-4s4 3 7-6"/>',
  toc: '<path d="M4 6h10M4 12h10M4 18h10M18 6h2M18 12h2M18 18h2"/>',
  caption: '<rect x="4" y="4" width="16" height="10" rx="1.5"/><path d="M6 18h12"/>',
  footnote: '<path d="M5 6h10M5 11h14M5 17h8"/><path d="M18 4v4M16.5 6h3"/>',
  endnote: '<path d="M5 6h14M5 11h10M5 17h12"/><circle cx="18" cy="11" r="1.5"/>',
  citation: '<path d="M5 6h14M5 12h10M5 18h12"/><path d="M17 11l2 1-2 1"/>',
  bibliography: '<path d="M5 4h11a2 2 0 0 1 2 2v14H7a2 2 0 0 1-2-2V4z"/><path d="M9 8h5M9 12h5M9 16h3"/>',
  date: '<rect x="4" y="5" width="16" height="15" rx="1.5"/><path d="M8 3v4M16 3v4M4 10h16M8.5 14h2M13.5 14h2"/>',
  formula: '<path d="M17 6H8l5 6-5 6h9"/>',
  symbol: '<path d="M7 18h10M8.5 18a5.5 5.5 0 1 1 7 0"/>',
  field: '<path d="M9 4H7a2 2 0 0 0-2 2v3a2 2 0 0 1-2 2 2 2 0 0 1 2 2v3a2 2 0 0 0 2 2h2M15 4h2a2 2 0 0 1 2 2v3a2 2 0 0 0 2 2 2 2 0 0 0-2 2v3a2 2 0 0 1-2 2h-2"/>',

  // 页面设置与页眉页脚
  paper: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>',
  portrait: '<rect x="6" y="3" width="12" height="18" rx="1.5"/>',
  landscape: '<rect x="3" y="6" width="18" height="12" rx="1.5"/>',
  margins: '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M8 4v16M16 4v16M4 8h16M4 16h16" stroke-dasharray="2 1.5"/>',
  columns: '<rect x="4" y="4" width="6.5" height="16" rx="1"/><rect x="13.5" y="4" width="6.5" height="16" rx="1"/>',
  theme: '<circle cx="12" cy="12" r="8"/><path d="M12 4a8 8 0 0 0 0 16V4z" fill="currentColor" opacity=".2"/>',
  pageColor: '<path d="M6 3h8l4 4v14H6z"/><circle cx="12" cy="14" r="3" opacity=".4" fill="currentColor"/>',
  watermark: '<path d="M12 3.5S6.5 9.5 6.5 14a5.5 5.5 0 0 0 11 0c0-4.5-5.5-10.5-5.5-10.5z"/>',
  header: '<rect x="4" y="4" width="16" height="16" rx="1.5"/><path d="M4 9h16"/>',
  footer: '<rect x="4" y="4" width="16" height="16" rx="1.5"/><path d="M4 15h16"/>',
  headerFooter: '<rect x="5" y="3" width="14" height="18" rx="1.5"/><path d="M8 6.5h8M8 17.5h8" stroke-width="2"/><path d="M8 11h8M8 13.5h5" opacity=".3"/>',
  pageNumber: '<path d="M9 4 7 20M17 4l-2 16M5 9h15M4 15h15"/>',
  firstPage: '<rect x="5" y="3" width="14" height="18" rx="1.5"/><path d="M8 8h8M8 12h5"/>',
  evenPages: '<rect x="4" y="4" width="7" height="16" rx="1"/><rect x="13" y="4" width="7" height="16" rx="1"/>',

  // 审阅与视图
  check: '<path d="M9 12l2 2 4-4"/><circle cx="12" cy="12" r="8.5"/>',
  comment: '<path d="M5 5h14v10H9l-4 4V5z"/>',
  commentNew: '<path d="M5 5h14v10H9l-4 4V5z"/><path d="M12 8v4M10 10h4"/>',
  lock: '<rect x="5" y="11" width="14" height="9" rx="1.5"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11"/>',
  unlock: '<rect x="5" y="11" width="14" height="9" rx="1.5"/><path d="M8 11V7.5a4 4 0 0 1 7.6-1.7"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  pageView: '<rect x="5" y="3.5" width="14" height="17" rx="1.5"/><path d="M8 8h8M8 12h8M8 16h5"/>',
  focus: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/><circle cx="12" cy="12" r="2"/>',
  read: '<path d="M3 6.5C5.5 5 9 5.5 12 7.5c3-2 6.5-2.5 9-1v11.5c-2.5-1.5-6-1-9 1-3-2-6.5-2.5-9-1V6.5z"/><path d="M12 7.5V19"/>',
  ruler: '<path d="m4 15 11-11 5 5L9 20z"/><path d="M8.5 10.5l2 2M11.5 7.5l2 2M5.5 13.5l2 2"/>',
  grid: '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M4 9.5h16M4 14.5h16M9.5 4v16M14.5 4v16"/>',
  marks: '<path d="M13 4v16M17 4v16M13 4h-3a4 4 0 0 0 0 8h3"/>',
  moon: '<path d="M19.5 14.5A7.5 7.5 0 0 1 9.5 4.5a7.5 7.5 0 1 0 10 10z"/>',
  source: '<path d="m8 7-4 5 4 5M16 7l4 5-4 5M13 5l-2 14"/>',
  zoomOut: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 4.5 4.5M8 10.5h5"/>',
  zoomIn: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 4.5 4.5M8 10.5h5M10.5 8v5"/>',
  zoomActual: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><path d="M7.3 10.2 8.8 8.7v6.6M14.7 10.2l1.5-1.5v6.6"/><circle cx="12" cy="10.2" r="0.9" fill="currentColor" stroke="none"/><circle cx="12" cy="13.8" r="0.9" fill="currentColor" stroke="none"/>',
  fit: '<path d="M4 5v14M20 5v14M7 12h10M9.5 9.5 7 12l2.5 2.5M14.5 9.5 17 12l-2.5 2.5"/>',
  find: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 5 5"/>',
  jump: '<path d="M4 12h13M13 7l5 5-5 5M4 5v14"/>',
  stats: '<path d="M4 20h16"/><path d="M7 20v-7M12 20V6M17 20v-10"/>',
  pagePrev: '<path d="m15 5-7 7 7 7"/>',
  pageNext: '<path d="m9 5 7 7-7 7"/>',
  pin: '<path d="M9 4h6v5l2.5 2.5h-11L9 9z"/><path d="M12 11.5V20"/>',
  more: '<circle cx="5" cy="12" r="1.1" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.1" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1.1" fill="currentColor" stroke="none"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',

  // 动态上下文：表格
  tableSelectAll: '<rect x="4" y="4" width="16" height="16" rx="1.5" stroke-dasharray="2.5 1.5"/><path d="M8 8h8v8H8z" fill="currentColor" opacity=".18"/>',
  tableHeaderRow: '<rect x="4" y="4" width="16" height="16" rx="1.5"/><path d="M4 9h16"/><rect x="4" y="4" width="16" height="5" fill="currentColor" opacity=".25" stroke="none"/>',
  tableHeaderCol: '<rect x="4" y="4" width="16" height="16" rx="1.5"/><path d="M9.5 4v16"/><rect x="4" y="4" width="5.5" height="16" fill="currentColor" opacity=".25" stroke="none"/>',
  tableRepeatHeader: '<rect x="4" y="4" width="16" height="5" rx=".8" fill="currentColor" opacity=".22"/><path d="M4 13h10M16 14l2.5 2.5L16 19M18.5 16.5H13"/>',
  tableBandedRows: '<rect x="4" y="4" width="16" height="16" rx="1.5"/><rect x="4" y="8" width="16" height="4" fill="currentColor" opacity=".22" stroke="none"/><rect x="4" y="16" width="16" height="4" fill="currentColor" opacity=".22" stroke="none"/>',
  selectRow: '<rect x="4" y="4" width="16" height="16" rx="1.5" opacity=".45"/><rect x="4" y="9.5" width="16" height="5" rx=".5" fill="currentColor" opacity=".24"/>',
  selectCol: '<rect x="4" y="4" width="16" height="16" rx="1.5" opacity=".45"/><rect x="9.5" y="4" width="5" height="16" rx=".5" fill="currentColor" opacity=".24"/>',
  sortAsc: '<path d="M7 18V6M4.5 8.5 7 6l2.5 2.5"/><path d="M13 8h7M13 12h5M13 16h3"/>',
  sortDesc: '<path d="M7 6v12M4.5 15.5 7 18l2.5-2.5"/><path d="M13 8h3M13 12h5M13 16h7"/>',
  rowAbove: '<rect x="4" y="11" width="16" height="9" rx="1"/><path d="M4 15.5h16M12 4v5M9.5 6.5h5"/>',
  rowBelow: '<rect x="4" y="4" width="16" height="9" rx="1"/><path d="M4 8.5h16M12 15v5M9.5 17.5h5"/>',
  colLeft: '<rect x="11" y="4" width="9" height="16" rx="1"/><path d="M15.5 4v16M4 12h5M6.5 9.5v5"/>',
  colRight: '<rect x="4" y="4" width="9" height="16" rx="1"/><path d="M8.5 4v16M15 12h5M17.5 9.5v5"/>',
  delRow: '<rect x="4" y="5" width="16" height="14" rx="1"/><path d="M4 10h16M4 14h16"/><path d="m9.5 10.5 5 3M14.5 10.5l-5 3"/>',
  delCol: '<rect x="4" y="5" width="16" height="14" rx="1"/><path d="M9.5 5v14M14.5 5v14"/><path d="m10.5 10 3 4M13.5 10l-3 4"/>',
  trash: '<path d="M5 7h14M9 7V4.5h6V7M7 7l1 13h8l1-13M10 11v5M14 11v5"/>',
  mergeCells: '<rect x="4" y="5" width="16" height="14" rx="1.5"/><path d="m8 12 3-2.5v5L8 12zM16 12l-3-2.5v5L16 12z" fill="currentColor" stroke="none"/>',
  splitCell: '<rect x="4" y="5" width="16" height="14" rx="1.5"/><path d="M12 5v14" stroke-dasharray="2 2"/><path d="M9.5 12H6.5M14.5 12h3"/>',
  distributeCols: '<path d="M4 5v14M12 5v14M20 5v14M6 12h4M14 12h4"/>',
  vAlignTop: '<path d="M4 5h16M8 9h8M10 13h4"/>',
  vAlignMiddle: '<path d="M4 12h16M8 8h8M8 16h8"/>',
  vAlignBottom: '<path d="M4 19h16M8 15h8M10 11h4"/>',
  borderGrid: '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M4 12h16M12 4v16"/>',
  borderThreeLine: '<path d="M4 5h16" stroke-width="2.2"/><path d="M4 10h16"/><path d="M4 19h16" stroke-width="2.2"/>',
  borderNone: '<rect x="4" y="4" width="16" height="16" rx="1" stroke-dasharray="2.5 2.5" opacity=".45"/>',

  // 动态上下文：图片与形状
  replaceImage: '<rect x="3.5" y="5" width="13" height="11" rx="1.5"/><path d="M16 14h4v5h-9v-3"/><path d="m17 7 3-2.5M17 7h3v-3"/>',
  wrapText: '<path d="M4 6h16M4 18h16M4 10h5M4 14h5"/><rect x="11" y="9" width="9" height="6" rx="1" fill="currentColor" opacity=".18"/>',
  rotateLeft: '<path d="M7.5 8A6.5 6.5 0 1 1 6 14"/><path d="M7 4v4.5h4.5"/>',
  rotateRight: '<path d="M16.5 8A6.5 6.5 0 1 0 18 14"/><path d="M17 4v4.5h-4.5"/>',
  flipH: '<path d="M12 4v16" stroke-dasharray="2 2"/><path d="M9 7 4 12l5 5V7zM15 7l5 5-5 5V7z"/>',
  flipV: '<path d="M4 12h16" stroke-dasharray="2 2"/><path d="M7 9 12 4l5 5H7zM7 15l5 5 5-5H7z"/>',
  crop: '<path d="M7 3v14h14M3 7h14v14"/>',
  resetSize: '<path d="M4.5 12a7.5 7.5 0 1 1 2 5.2"/><path d="M4.5 7v5h5"/>',
  fillColor: '<path d="m4 13 7-7 6 6-7 7-6-6z"/><path d="M19 15c0 2-1.5 3.5-1.5 3.5S16 17 16 15a1.5 1.5 0 0 1 3 0z" fill="currentColor" stroke="none"/>',
  strokeColor: '<rect x="4" y="4" width="16" height="16" rx="2" stroke-width="2.2"/>',
  strokeWeight: '<path d="M4 7h16" stroke-width="1.2"/><path d="M4 12h16" stroke-width="2.2"/><path d="M4 17.5h16" stroke-width="3.2"/>',

  // 演示文稿（BPptx）专属图标
  slideNew: '<rect x="3" y="4.5" width="18" height="13" rx="1.8"/><path d="M12 8.5v5M9.5 11h5M8 20.5h8"/>',
  slideDuplicate: '<rect x="3" y="4" width="13" height="10" rx="1.5"/><rect x="8" y="9" width="13" height="10" rx="1.5" fill="var(--bg-card, #fff)"/>',
  play: '<polygon points="7,5 19,12 7,19" fill="currentColor" stroke="currentColor" stroke-linejoin="round"/>',
  presenter: '<rect x="3" y="4" width="12" height="9" rx="1.2"/><rect x="17" y="4" width="4" height="5" rx=".8"/><path d="M17 12h4M17 15h4M4 17h10M4 20h7"/>',
  layers: '<polygon points="12,4 21,9 12,14 3,9"/><path d="m3 14 9 5 9-5"/>',
  notes: '<rect x="4" y="4" width="16" height="16" rx="1.8"/><path d="M8 9h8M8 13h8M8 17h5"/>',
  transition: '<rect x="3" y="5" width="10" height="14" rx="1.5" opacity=".45"/><rect x="11" y="5" width="10" height="14" rx="1.5"/><path d="m8 12 4 0m-2-2 2 2-2 2"/>',
  sparkle: '<path d="M12 3l2.2 5.8L20 11l-5.8 2.2L12 19l-2.2-5.8L4 11l5.8-2.2z"/>',
  bringFront: '<rect x="3.5" y="9.5" width="10" height="10" rx="1.2" opacity=".45"/><rect x="9.5" y="4.5" width="11" height="11" rx="1.4" fill="var(--bg-card, #fff)"/>',
  sendBack: '<rect x="9.5" y="4.5" width="11" height="11" rx="1.4" opacity=".45"/><rect x="3.5" y="9.5" width="10" height="10" rx="1.2" fill="var(--bg-card, #fff)"/>',
  outline: '<path d="M4 6h16M8 11h12M8 15h12M4 20h16"/><circle cx="5" cy="11" r="1" fill="currentColor" stroke="none"/><circle cx="5" cy="15" r="1" fill="currentColor" stroke="none"/>',
};

export function ToolIcon({ name, size = 15, className }: { name: ToolIconName; size?: number; className?: string }) {
  return (
    <svg
      className={className ?? "ed-rb-icon"}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.65}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: PATHS[name] }}
    />
  );
}
