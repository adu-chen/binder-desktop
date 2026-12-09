import { useState } from "react";
import { BinderWordmark } from "../brand/BinderWordmark";
import { PaneHideButton } from "./PaneHideButton";

interface AppTitleBarProps {
  /** 可选：欢迎页仍显示 Binder；工作台不传，避免占用编辑区标题。 */
  title?: string;
  /** 工作台标题栏居中展示 Binder 名称（未传 pathLabel 时回落）。 */
  brand?: boolean;
  /** 侧栏顶部展示的当前选中路径（如 ···/文件名.docx 或根目录路径）；随文件树隐藏。 */
  pathLabel?: string;
  /** 点击 pathLabel 时自动复制的完整路径。 */
  copyPath?: string;
  /** 隐藏左侧文件树/侧栏窗口回调；仅主应用仍有多于 1 个可见窗口时传入。 */
  onHideSidePane?: () => void;
}

/**
 * Binder 自有窗口标题栏：配合 Tauri macOS overlay titlebar，保留系统 traffic lights。
 * 工作台侧栏可见时居中显示当前选中文件/文件夹路径（点击一键复制完整路径），右侧放置隐藏文件树窗口按钮；
 * 隐藏侧栏时仅保留红黄绿安全区。
 * 拖动交给 Tauri 注入的 data-tauri-drag-region 脚本处理，避免 React 事件与 overlay 命中层偏差。
 */
export function AppTitleBar({
  title,
  brand = false,
  pathLabel,
  copyPath,
  onHideSidePane,
}: AppTitleBarProps) {
  const [copied, setCopied] = useState(false);

  const handleCopyPath = async () => {
    const text = (copyPath ?? pathLabel ?? "").trim();
    if (!text) return;
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1400);
    } catch {
      // 剪贴板权限拒绝时静默
    }
  };

  return (
    <header className="app-titlebar" data-tauri-drag-region="deep">
      {pathLabel ? (
        <button
          type="button"
          className={`app-titlebar-path${copied ? " is-copied" : ""}`}
          data-tauri-drag-region="false"
          title={copied ? "已复制路径" : `点击复制路径：${copyPath ?? pathLabel}`}
          aria-label={`点击复制路径 ${copyPath ?? pathLabel}`}
          onClick={() => void handleCopyPath()}
        >
          <span className="app-titlebar-path-text">{copied ? "已复制路径" : pathLabel}</span>
        </button>
      ) : brand ? (
        <div className="app-titlebar-brand" aria-label="Binder">
          <BinderWordmark size={15} color="var(--ink)" dot={false} />
        </div>
      ) : null}
      {title ? <div className="app-titlebar-title" title={title}>{title}</div> : null}
      {onHideSidePane && (
        <div className="app-titlebar-ops" data-tauri-drag-region="false">
          <PaneHideButton pane="side" label="隐藏文件树窗口" onClick={onHideSidePane} />
        </div>
      )}
    </header>
  );
}
