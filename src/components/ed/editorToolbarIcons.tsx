/**
 * 编辑器工具栏统一图标集（ED-TOOLBAR-RIBBON-01）。
 * 全部使用 24×24 viewBox、1.7px stroke；小按钮 16px、大按钮 22px。
 * 只做视觉符号，不承载业务语义；点击语义由调用方定义。
 */
export type ToolIconName =
  | "save" | "export" | "print" | "undo" | "redo" | "painter"
  | "fontUp" | "fontDown" | "bold" | "italic" | "underline" | "strike"
  | "superscript" | "subscript" | "fontColor" | "highlight" | "case" | "code" | "clear"
  | "bullets" | "numbering" | "outdent" | "indent" | "alignLeft" | "alignCenter"
  | "alignRight" | "alignJustify" | "lineSpacing" | "spacing" | "shading" | "border"
  | "quote" | "codeBlock" | "listMoveLeft" | "listMoveRight"
  | "link" | "image" | "table" | "pageBreak" | "cover" | "callout" | "textBox" | "toc" | "date"
  | "formula" | "symbol" | "field"
  | "paper" | "portrait" | "landscape" | "margins" | "columns" | "pageColor" | "watermark"
  | "header" | "footer" | "pageNumber" | "firstPage" | "evenPages"
  | "ruler" | "grid" | "marks" | "moon" | "source" | "fit" | "find" | "jump" | "stats"
  | "pagePrev" | "pageNext" | "pin" | "more" | "chevronDown";

const PATHS: Record<ToolIconName, string> = {
  save: '<path d="M5 4h11l3 3v13H5z"/><path d="M8 4v6h8V4"/><path d="M8 20v-6h8v6"/>',
  export: '<path d="M12 15V3"/><path d="m7 8 5-5 5 5"/><path d="M4 14v6h16v-6"/>',
  print: '<path d="M7 8V3h10v5"/><path d="M5 8h14v8H5z"/><path d="M7 16h10v5H7z"/><path d="M8 11h.01"/>',
  undo: '<path d="m9 7-5 5 5 5"/><path d="M5 12h8a6 6 0 0 1 6 6v1"/>',
  redo: '<path d="m15 7 5 5-5 5"/><path d="M19 12h-8a6 6 0 0 0-6 6v1"/>',
  painter: '<rect x="4" y="4" width="14" height="5" rx="1"/><path d="M18 6h2v5h-8v3"/><path d="M10 14h4v6h-4z"/>',
  fontUp: '<path d="M4 18 9 6l5 12M6 14h6"/><path d="M18 9v8M15 12h6"/>',
  fontDown: '<path d="M4 18 9 6l5 12M6 14h6"/><path d="M15 13h6"/>',
  bold: '<path d="M7 4h5a4 4 0 0 1 0 8H7zM7 12h6a4 4 0 0 1 0 8H7z"/>',
  italic: '<path d="M10 4h7M7 20h7M14 4l-4 16"/>',
  underline: '<path d="M7 4v7a5 5 0 0 0 10 0V4M5 21h14"/>',
  strike: '<path d="M4 12h16M8 7c1-2 7-2 8 1M8 17c1 2 7 2 8-1"/>',
  superscript: '<path d="M4 18 9 7M9 18 4 7"/><path d="M15 10h4V6"/>',
  subscript: '<path d="M4 18 9 7M9 18 4 7"/><path d="M15 14h4v4"/>',
  fontColor: '<path d="M6 18 12 5l6 13M8 14h8"/>',
  highlight: '<path d="M4 20h16M6 16l8-10 4 4-8 8H6z"/>',
  case: '<path d="M4 18 8 6l4 12M5 14h6"/><path d="M15 18l3-8 3 8M16 15h4"/>',
  code: '<path d="m9 8-4 4 4 4M15 8l4 4-4 4"/>',
  clear: '<path d="M4 16 14 6l4 4-8 8H6z"/><path d="M10 20h10"/>',
  bullets: '<circle cx="5" cy="7" r="1" fill="currentColor" stroke="none"/><circle cx="5" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="5" cy="17" r="1" fill="currentColor" stroke="none"/><path d="M9 7h11M9 12h11M9 17h11"/>',
  numbering: '<path d="M4 6h2v4M4 14h2v4M4 18h3"/><path d="M10 8h10M10 16h10"/>',
  outdent: '<path d="M4 6h16M10 12h10M10 18h10"/><path d="m4 10-2 2 2 2"/>',
  indent: '<path d="M4 6h16M10 12h10M10 18h10"/><path d="m2 10 2 2-2 2"/>',
  alignLeft: '<path d="M4 6h16M4 10h10M4 14h16M4 18h8"/>',
  alignCenter: '<path d="M4 6h16M7 10h10M4 14h16M8 18h8"/>',
  alignRight: '<path d="M4 6h16M10 10h10M4 14h16M12 18h8"/>',
  alignJustify: '<path d="M4 6h16M4 10h16M4 14h16M4 18h16"/>',
  lineSpacing: '<path d="M6 4v16M6 4 3 7M6 4l3 3M6 20l-3-3M6 20l3-3M12 7h8M12 12h8M12 17h8"/>',
  spacing: '<path d="M4 4h16M4 20h16"/><path d="M12 8v8M9 11h6"/>',
  shading: '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M4 20 20 4" opacity=".55"/>',
  border: '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M4 9h16"/>',
  quote: '<path d="M7 7H4v5h5V7c0-2-1-3-2-3M17 7h-3v5h5V7c0-2-1-3-2-3"/>',
  codeBlock: '<path d="m8 7-4 5 4 5M16 7l4 5-4 5M13 5l-2 14"/>',
  listMoveLeft: '<path d="M4 6h16M4 12h10M4 18h16"/><path d="m16 10 2 2-2 2"/>',
  listMoveRight: '<path d="M4 6h16M10 12h10M4 18h16"/><path d="m18 10 2 2-2 2"/>',
  link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.5 1.5M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.5-1.5"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="1.5"/><circle cx="9" cy="9" r="1.6"/><path d="m4 18 5-5 4 4 3-3 4 4"/>',
  table: '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M4 10h16M4 15h16M10 4v16M15 4v16"/>',
  pageBreak: '<path d="M6 3h8l5 5v5H6zM6 16h13v5H6z"/><path d="M3 12h18" stroke-dasharray="2 2"/>',
  cover: '<path d="M6 3h9l4 4v14H6z"/><path d="M9 9h6M9 13h6"/>',
  callout: '<path d="M5 5h14v10H9l-4 4z"/><path d="M8 9h8M8 12h5"/>',
  textBox: '<rect x="3.5" y="5" width="17" height="14" rx="1.5"/><path d="M7 9h10M7 12h10M7 15h6"/>',
  toc: '<path d="M4 6h10M4 12h10M4 18h10M18 6h2M18 12h2M18 18h2"/>',
  date: '<rect x="4" y="5" width="16" height="15" rx="1"/><path d="M8 3v4M16 3v4M4 10h16M8 14h2M14 14h2M8 17h2"/>',
  formula: '<path d="M5 19 11 5h7M9 12h6"/>',
  symbol: '<path d="M12 4v16M5 8l14 8M19 8 5 16"/>',
  field: '<path d="M9 4H7a2 2 0 0 0-2 2v3a2 2 0 0 1-2 2 2 2 0 0 1 2 2v3a2 2 0 0 0 2 2h2M15 4h2a2 2 0 0 1 2 2v3a2 2 0 0 0 2 2 2 2 0 0 0-2 2v3a2 2 0 0 1-2 2h-2"/>',
  paper: '<path d="M6 3h8l5 5v13H6z"/><path d="M14 3v5h5"/>',
  portrait: '<rect x="6" y="3" width="12" height="18" rx="1"/>',
  landscape: '<rect x="3" y="6" width="18" height="12" rx="1"/>',
  margins: '<rect x="3" y="3" width="18" height="18"/><path d="M8 3v18M16 3v18"/>',
  columns: '<rect x="4" y="4" width="6" height="16"/><rect x="14" y="4" width="6" height="16"/>',
  pageColor: '<path d="M6 3h8l5 5v13H6z"/><path d="M9 17h6" opacity=".5"/>',
  watermark: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>',
  header: '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M4 9h16"/>',
  footer: '<rect x="4" y="4" width="16" height="16" rx="1"/><path d="M4 15h16"/>',
  pageNumber: '<path d="M9 4 7 20M17 4l-2 16M5 9h16M4 15h16"/>',
  firstPage: '<rect x="5" y="3" width="14" height="18" rx="1"/><path d="M8 8h8M8 12h5"/>',
  evenPages: '<rect x="4" y="4" width="7" height="16"/><rect x="13" y="4" width="7" height="16"/>',
  ruler: '<path d="m4 15 11-11 5 5L9 20z"/><path d="M8 11l2 2M11 8l2 2M5 14l2 2"/>',
  grid: '<rect x="4" y="4" width="16" height="16"/><path d="M4 9h16M4 14h16M9 4v16M14 4v16"/>',
  marks: '<path d="M6 4h9a4 4 0 0 1 0 8H6zM6 12h6a4 4 0 0 1 0 8H6z"/><path d="M6 4v16"/>',
  moon: '<path d="M20 14.5A8 8 0 0 1 9.5 4 8 8 0 1 0 20 14.5z"/>',
  source: '<path d="m8 7-4 5 4 5M16 7l4 5-4 5M13 5l-2 14"/>',
  fit: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  find: '<circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 5 5"/>',
  jump: '<path d="M4 12h14M14 7l5 5-5 5M4 5v14"/>',
  stats: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
  pagePrev: '<path d="m15 5-7 7 7 7"/>',
  pageNext: '<path d="m9 5 7 7-7 7"/>',
  pin: '<path d="M9 4h6v5l3 3H6l3-3z"/><path d="M12 12v8"/>',
  more: '<circle cx="5" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="19" cy="12" r="1" fill="currentColor" stroke="none"/>',
  chevronDown: '<path d="m6 9 6 6 6-6"/>',
};

export function ToolIcon({ name, size = 16, className }: { name: ToolIconName; size?: number; className?: string }) {
  return (
    <svg
      className={className ?? "ed-rb-icon"}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.7}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      dangerouslySetInnerHTML={{ __html: PATHS[name] }}
    />
  );
}
