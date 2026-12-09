export type HideablePaneKind = "side" | "editor" | "agent";

export interface PaneHideButtonProps {
  /** 对应主工作台分栏类型，决定窗口折叠图标方向（左栏收起 / 编辑器收起 / 右栏收起）。 */
  pane: HideablePaneKind;
  /** 无障碍标签与悬停提示（如「隐藏文件树窗口」「隐藏编辑器窗口」「隐藏 Agent 窗口」）。 */
  label: string;
  onClick: () => void;
  className?: string;
}

/**
 * 主工作台各分栏统一的「隐藏窗口」操作按钮（窗口框线 + 方向收起图标，避免与新建 `+` 产生歧义）。
 * 仅在当前主应用仍保留多于 1 个可见分栏时由 Workbench 传入并渲染；
 * 剩余最后一个主分栏时不渲染此按钮（不可触发、成隐藏无状态）。
 */
export function PaneHideButton({ pane, label, onClick, className }: PaneHideButtonProps) {
  return (
    <button
      type="button"
      className={`pane-hide-btn${className ? ` ${className}` : ""}`}
      data-tauri-drag-region="false"
      aria-label={label}
      title={label}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 16 16"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="2" y="2.75" width="12" height="10.5" rx="1.75" />
        {pane === "side" && (
          <>
            <path d="M6 2.75v10.5" />
            <path d="M10.75 6.25 9 8l1.75 1.75" />
          </>
        )}
        {pane === "editor" && (
          <>
            <path d="M2 5.75h12" />
            <path d="M6.25 8.25 8 10l1.75-1.75" />
          </>
        )}
        {pane === "agent" && (
          <>
            <path d="M10 2.75v10.5" />
            <path d="M5.25 6.25 7 8 5.25 9.75" />
          </>
        )}
      </svg>
    </button>
  );
}
