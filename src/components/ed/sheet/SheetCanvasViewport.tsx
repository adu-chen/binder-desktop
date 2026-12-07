import type {
  ClipboardEvent as ReactClipboardEvent,
  KeyboardEvent as ReactKeyboardEvent,
  MouseEvent as ReactMouseEvent,
  ReactNode,
  RefObject,
} from "react";

export interface SheetCanvasViewportProps {
  loading: boolean;
  readOnly?: boolean;
  sheetName: string;
  canvasRef: RefObject<HTMLCanvasElement>;
  scrollContainerRef: RefObject<HTMLDivElement>;
  totalWidth: number;
  totalHeight: number;
  cursorStyle: string;
  onScroll: () => void;
  onMouseDown: (event: ReactMouseEvent<HTMLDivElement>) => void;
  onMouseMove: (event: ReactMouseEvent<HTMLDivElement>) => void;
  onMouseUp: (event: ReactMouseEvent<HTMLDivElement>) => void;
  onDoubleClick?: (event: ReactMouseEvent<HTMLDivElement>) => void;
  onContextMenu?: (event: ReactMouseEvent<HTMLDivElement>) => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => void;
  onPaste?: (event: ReactClipboardEvent<HTMLElement>) => void;
  children?: ReactNode;
}

/**
 * WP-2.1 · 共享 High-DPI Canvas 2D 电子表格主视口（同时服务只读预览 `readOnly=true` 与可编辑 `SheetEditor`）。
 * 只读态禁用双击编辑、粘贴与写入右键菜单，但保持像素级一致的网格渲染、虚拟滚动、选区与复制体验。
 */
export function SheetCanvasViewport({
  loading,
  readOnly = false,
  sheetName,
  canvasRef,
  scrollContainerRef,
  totalWidth,
  totalHeight,
  cursorStyle,
  onScroll,
  onMouseDown,
  onMouseMove,
  onMouseUp,
  onDoubleClick,
  onContextMenu,
  onKeyDown,
  onPaste,
  children,
}: SheetCanvasViewportProps) {
  return (
    <div
      data-sheet-viewport="true"
      data-readonly={readOnly ? "true" : "false"}
      style={{
        position: "relative",
        flex: 1,
        minHeight: 0,
        overflow: "hidden",
        background: "var(--bg-card, #FFFFFF)",
      }}
    >
      {loading ? (
        <div style={{ padding: "24px", fontSize: "13px", color: "var(--ink-3)" }}>
          {readOnly ? "正在载入工作簿只读预览…" : "正在载入工作簿会话…"}
        </div>
      ) : (
        <>
          <canvas
            ref={canvasRef}
            style={{
              position: "absolute",
              top: 0,
              left: 0,
              display: "block",
              pointerEvents: "none",
            }}
          />
          <div
            ref={scrollContainerRef}
            tabIndex={0}
            role="grid"
            aria-label={sheetName || "电子表格"}
            aria-readonly={readOnly || undefined}
            onScroll={onScroll}
            onMouseDown={onMouseDown}
            onMouseMove={onMouseMove}
            onMouseUp={onMouseUp}
            onDoubleClick={readOnly ? undefined : onDoubleClick}
            onContextMenu={readOnly ? undefined : onContextMenu}
            onKeyDown={onKeyDown}
            onPaste={readOnly ? undefined : onPaste}
            style={{
              position: "absolute",
              inset: 0,
              overflow: "auto",
              outline: "none",
              cursor: readOnly ? "cell" : cursorStyle,
            }}
          >
            {/* 虚拟滚动撑开层：支撑原生丝滑滚轮与滚动条 */}
            <div
              style={{
                width: `${totalWidth}px`,
                height: `${totalHeight}px`,
                pointerEvents: "none",
              }}
            />
          </div>
          {children}
        </>
      )}
    </div>
  );
}
