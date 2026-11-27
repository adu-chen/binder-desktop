import { BinderWordmark } from "../brand/BinderWordmark";

interface AppTitleBarProps {
  /** 可选：欢迎页仍显示 Binder；工作台不传，避免占用编辑区标题。 */
  title?: string;
  /** 工作台标题栏居中展示 Binder 名称。 */
  brand?: boolean;
}

/**
 * Binder 自有窗口标题栏：配合 Tauri macOS overlay titlebar，保留系统 traffic lights。
 * 工作台只显示居中的 Binder 名称，不再显示文档标题；workspace 交互统一放到模块栏 Logo。
 * 拖动交给 Tauri 注入的 data-tauri-drag-region 脚本处理，避免 React 事件与 overlay 命中层偏差。
 */
export function AppTitleBar({ title, brand = false }: AppTitleBarProps) {
  return (
    <header className="app-titlebar" data-tauri-drag-region="deep">
      {brand ? (
        <div className="app-titlebar-brand" aria-label="Binder">
          <BinderWordmark size={15} color="var(--ink)" dot={false} />
        </div>
      ) : null}
      {title ? <div className="app-titlebar-title" title={title}>{title}</div> : null}
    </header>
  );
}
