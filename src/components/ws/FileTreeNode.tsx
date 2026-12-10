import { useEffect, useRef, useState } from "react";
import { startReferenceDrag } from "../../services/referenceDrag";
import { makeDocReference } from "../../services/referencePayload";
import { getFormatSpec, resolveOpenMode } from "../../types/fileFormats";

/**
 * 文件树单节点（A-SYS-C-T-02 §3 Side Panel WS · 参考稿 §6.4）。
 * FileNodeState 是会话状态：normal · open（锈红左条）· dirty_open（红点）· pending_diff（数字 badge）。
 * 只读预览不是禁用态，而是打开模式标记；它可与 open 等状态叠加。
 */

export type FileNodeState =
  | "normal"
  | "open"
  | "dirty_open"
  | "pending_diff";

export interface TreeNode {
  name: string;
  path: string; // rel_path（文件）或目录相对路径
  kind: "dir" | "file";
  docType?: string;
  isBDocx?: boolean;
  isEditableXlsx?: boolean;
  isEditablePptx?: boolean;
  children?: TreeNode[];
}

/** 文件类型 mono 字形（参考稿 §10：用 mono 字符，实现期可换图标库）。 */
function typeGlyph(docType?: string): string {
  switch (docType) {
    case "md":
    case "markdown":
      return "M↓";
    case "txt":
      return "TXT";
    case "docx":
      return "DOC";
    case "xlsx":
    case "xls":
      return "XLS";
    case "csv":
    case "tsv":
      return "CSV";
    case "pptx":
    case "ppt":
      return "PPT";
    case "pdf":
      return "PDF";
    case "html":
      return "<>";
    case "json":
      return "{}";
    case "yaml":
    case "yml":
      return "YML";
    case "toml":
      return "TML";
    case "xml":
      return "</>";
    case "css":
      return "CSS";
    case "js":
      return "JS";
    case "ts":
      return "TS";
    case "py":
      return "PY";
    case "sql":
      return "SQL";
    case "ods":
      return "ODS";
    case "tif":
    case "tiff":
      return "TIF";
    case "heic":
      return "HEI";
    default:
      return "·";
  }
}

interface FileTreeNodeProps {
  node: TreeNode;
  depth: number;
  openPath: string | null;
  /** 当前活动标签路径：展开祖先并滚动到可见范围；搜索态为 null。 */
  revealPath?: string | null;
  onOpenFile: (path: string) => void;
  /** 后续 PI 注入的动态状态覆盖（dirty_open/pending_diff），按 path 查。 */
  stateOverride?: Record<string, FileNodeState>;
  /** 后续 PI 注入的待裁决计数，按 path 查（pending_diff badge）。 */
  pendingCount?: Record<string, number>;
  /** 右键节点（文件：打开/重命名/导出/删除/复制路径；目录：新建/重命名/展开折叠/删除。PI-FE-13 迁移，CTX-MENU-01）。 */
  onContextMenu?: (
    path: string,
    x: number,
    y: number,
    kind: "dir" | "file",
    meta?: { expanded?: boolean; previewable?: boolean },
  ) => void;
  /** 预览类型（docx/Excel/PPT/媒体/图片）点击 → 只读预览（PI-FE-22/23/24）。 */
  onPreviewFile?: (path: string) => void;
  /** 当前激活目录（「＋」新建落点）；目录行命中时加激活态标记（WS-NEW-BUTTON-01）。 */
  activeDir?: string;
  /** 目录行点击时同步设为激活区域。 */
  onActivateDir?: (path: string) => void;
  /** 可选受控折叠目录集（供 UiCommandRegistry 与 L1 UiSnapshot 精确同步）。 */
  collapsedFolders?: Set<string>;
  /** 可选目录展开/折叠回调。 */
  onToggleFolder?: (path: string, nextExpanded: boolean) => void;
  /** reveal 滚动完成后回调（用于消费一次性的 Agent reveal）。 */
  onRevealHandled?: (path: string) => void;
  /** Agent reveal 的递增序号：同一路径再次 reveal 时也强制重新滚动。 */
  revealNonce?: number;
}

/**
 * @GOV
 * codes:    BR-WS-DATA-001-RB-WS-WS-FS-030
 * type:     RB
 * chain:    WS-FS
 * rules:    BR-WS-DATA-001
 * boundary: in=FileTreeNodeProps | out=FileTreeNodeSurface | does_not=own_db_truth
 */
export function FileTreeNode({
  node,
  depth,
  openPath,
  revealPath,
  onOpenFile,
  stateOverride,
  pendingCount,
  onContextMenu,
  onPreviewFile,
  activeDir,
  onActivateDir,
  collapsedFolders,
  onToggleFolder,
  onRevealHandled,
  revealNonce = 0,
}: FileTreeNodeProps) {
  const [localExpanded, setLocalExpanded] = useState(true);
  const expanded = collapsedFolders ? !collapsedFolders.has(node.path) : localExpanded;
  const indent = { paddingLeft: `${depth * 12 + 8}px` };

  // 活动标签切换时展开其所有祖先目录；用户之后仍可手动折叠。
  useEffect(() => {
    if (!revealPath) return;
    if (revealPath === node.path || revealPath.startsWith(`${node.path}/`)) {
      if (onToggleFolder) onToggleFolder(node.path, true);
      else setLocalExpanded(true);
    }
  }, [revealPath, node.path, onToggleFolder]);

  if (node.kind === "dir") {
    return (
      <div className="ftn-dir" data-tree-path={node.path}>
        <button
          className={`ftn-row ftn-dir-row${activeDir === node.path ? " ftn-dir-active" : ""}`}
          style={indent}
          onClick={() => {
            if (onToggleFolder) onToggleFolder(node.path, !expanded);
            else setLocalExpanded((v) => !v);
            onActivateDir?.(node.path);
          }}
          onContextMenu={(e) => {
            if (!onContextMenu) return;
            e.preventDefault();
            onContextMenu(node.path, e.clientX, e.clientY, "dir", { expanded });
          }}
        >
          <span className="ftn-caret">{expanded ? "▾" : "▸"}</span>
          <span className="ftn-name">{node.name}</span>
        </button>
        {expanded &&
          node.children?.map((c) => (
            <FileTreeNode
              key={c.path}
              node={c}
              depth={depth + 1}
              openPath={openPath}
              revealPath={revealPath}
              onOpenFile={onOpenFile}
              stateOverride={stateOverride}
              pendingCount={pendingCount}
              onContextMenu={onContextMenu}
              onPreviewFile={onPreviewFile}
              activeDir={activeDir}
              onActivateDir={onActivateDir}
              collapsedFolders={collapsedFolders}
              onToggleFolder={onToggleFolder}
              onRevealHandled={onRevealHandled}
              revealNonce={revealNonce}
            />
          ))}
      </div>
    );
  }

  // 文件节点：只读预览是打开模式，不是禁用态；视觉用轻量 VIEW 标记，不降低文件名层级。
  // docx 成熟流程：原生 docx 点击 → 只读预览；编辑草稿入口统一在右键菜单（创建/打开编辑草稿）。
  //   BDocx（草稿/文件树新建/Agent 创建）与清单登记的可编辑 XLSX 点击 → 直接编辑；其余 office/csv/媒体/图片默认只读预览。
  // 预览/可编辑判定统一查格式表（BR-SYS-DATA-012）：清单登记（BDocx / 可编辑 XLSX）
  // 与草稿后缀只覆盖「默认只读」的办公格式，其余按表项默认表面分流。
  const spec = getFormatSpec(node.name || node.path);
  const openMode = resolveOpenMode(node.path, {
    registeredEditable: Boolean(node.isBDocx || node.isEditableXlsx || node.isEditablePptx),
  });
  // unsupported（.doc/.ppt）仍进只读预览呈现明确提示，不得落回文本编辑读盘。
  const previewable = openMode === "preview" ? Boolean(spec?.preview) : openMode === "unsupported";
  const overridden = stateOverride?.[node.path];
  const isOpen = openPath === node.path;
  const nodeState: FileNodeState = overridden ?? (isOpen ? "open" : "normal");
  const badge = pendingCount?.[node.path];
  const rowRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!revealPath || revealPath !== node.path) return;
    const row = rowRef.current;
    if (!row) return;
    const frame = requestAnimationFrame(() => {
      if (typeof row.scrollIntoView === "function") {
        row.scrollIntoView({ block: "center", inline: "nearest" });
      }
      onRevealHandled?.(node.path);
    });
    return () => cancelAnimationFrame(frame);
  }, [revealPath, node.path, revealNonce, onRevealHandled]);

  return (
    <button
      ref={rowRef}
      data-ftn-path={node.path}
      className={`ftn-row ftn-file ftn-${nodeState}${previewable ? " ftn-preview_only" : ""}`}
      style={indent}
      draggable
      onDragStart={(e) => startReferenceDrag(e.dataTransfer, makeDocReference(node.path))}
      onClick={() => (previewable ? onPreviewFile?.(node.path) : onOpenFile(node.path))}
      onContextMenu={(e) => {
        if (!onContextMenu) return;
        e.preventDefault();
        onContextMenu(node.path, e.clientX, e.clientY, "file", { previewable });
      }}
      title={previewable ? `${node.path}（只读预览）` : node.path}
    >
      <span className="ftn-type">{typeGlyph(node.docType)}</span>
      <span className="ftn-name">{node.name}</span>
      {previewable && (
        <span className="ftn-mode" aria-label="只读预览">
          <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" />
            <circle cx="12" cy="12" r="3" />
          </svg>
        </span>
      )}
      {nodeState === "dirty_open" && <span className="ftn-dot" aria-label="未保存" />}
      {nodeState === "pending_diff" && badge != null && <span className="ftn-badge">{badge}</span>}
    </button>
  );
}
