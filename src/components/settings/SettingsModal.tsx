import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ModelConfig } from "../ag/ModelConfig";
import { AccountSettingsView } from "./AccountSettingsView";
import { BillingSettingsView } from "./BillingSettingsView";
import {
  AgentRulesSettingsView,
  EditorPrefsSettingsView,
  GeneralAppearanceSettingsView,
  ShortcutsSettingsView,
  WorkspaceSystemSettingsView,
} from "./SettingsPlaceholders";

export type SettingsTabId =
  | "account"
  | "billing"
  | "models"
  | "agent"
  | "general"
  | "editor"
  | "shortcuts"
  | "system";

interface SettingsNavItem {
  id: SettingsTabId;
  group: string;
  label: string;
  description: string;
  keywords: string;
  live?: boolean;
  icon: ReactNode;
}

const NAV_ITEMS: readonly SettingsNavItem[] = [
  {
    id: "account",
    group: "账户与权益",
    label: "账户与用户管理",
    description: "管理个人资料、登录态、多端设备以及团队组织成员与权限。",
    keywords: "账户 用户 资料 登录 退出 设备 团队 成员 权限 account user",
    live: true,
    icon: (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <circle cx="8" cy="5.2" r="2.7" stroke="currentColor" strokeWidth="1.4" />
        <path d="M3 13.5c.8-2.4 2.7-3.6 5-3.6s4.2 1.2 5 3.6" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    id: "billing",
    group: "账户与权益",
    label: "订阅与配额",
    description: "查看当前套餐、本月预设模型调用额度、账单历史与兑换码。",
    keywords: "订阅 配额 套餐 账单 发票 升级 billing plan quota",
    live: true,
    icon: (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <rect x="2" y="3.5" width="12" height="9" rx="1.6" stroke="currentColor" strokeWidth="1.4" />
        <path d="M2 6.8h12M4.8 10h2.8" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    id: "models",
    group: "AI 与协作",
    label: "模型与密钥",
    description: "管理云端预设模型、BYOK 自定义模型、Provider API 密钥及四类能力模型偏好。",
    keywords: "模型 密钥 byok api key provider deepseek openai anthropic gemini model",
    live: true,
    icon: (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M8 2.2l5 2.8v6l-5 2.8-5-2.8V5l5-2.8z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
        <path d="M8 8v5.8M8 8L3 5M8 8l5-3" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
      </svg>
    ),
  },
  {
    id: "agent",
    group: "AI 与协作",
    label: "Agent 与规则",
    description: "配置辅助续写、Diff 审阅边界、全局写作偏好指令与外部能力扩展。",
    keywords: "agent 续写 diff 审阅 规则 system prompt mcp 工具 权限",
    icon: (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M8 2.3l1.3 3.4 3.4 1.3-3.4 1.3L8 11.7 6.7 8.3 3.3 7l3.4-1.3L8 2.3z" stroke="currentColor" strokeWidth="1.35" strokeLinejoin="round" />
        <path d="M12.2 11.2l.5 1.3 1.3.5-1.3.5-.5 1.3-.5-1.3-1.3-.5 1.3-.5.5-1.3z" fill="currentColor" />
      </svg>
    ),
  },
  {
    id: "general",
    group: "工作台与编辑",
    label: "通用与外观",
    description: "调整界面主题、语言、字号缩放及应用启动恢复行为。",
    keywords: "通用 外观 主题 深色 浅色 语言 字体 缩放 启动 general theme",
    icon: (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <circle cx="8" cy="8" r="2.4" stroke="currentColor" strokeWidth="1.4" />
        <path d="M8 2v1.6M8 12.4V14M2 8h1.6M12.4 8H14M3.8 3.8l1.1 1.1M11.1 11.1l1.1 1.1M12.2 3.8l-1.1 1.1M4.9 11.1l-1.1 1.1" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    id: "editor",
    group: "工作台与编辑",
    label: "编辑器偏好",
    description: "设置自动保存策略及 DOCX / PPTX / XLSX 多格式默认视图选项。",
    keywords: "编辑器 自动保存 docx pptx xlsx 标尺 网格线 公式栏 editor",
    icon: (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M3 3h7l3 3v7a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
        <path d="M5 8h6M5 10.8h4" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    id: "shortcuts",
    group: "工作台与编辑",
    label: "快捷键",
    description: "浏览全局、文档编辑与 Agent 协同快捷键，后续支持自定义改键。",
    keywords: "快捷键 热键 键盘 shortcut keybinding",
    icon: (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <rect x="1.8" y="4" width="12.4" height="8" rx="1.6" stroke="currentColor" strokeWidth="1.4" />
        <path d="M4.2 6.8h1.2M7.4 6.8h1.2M10.6 6.8h1.2M4.8 9.6h6.4" stroke="currentColor" strokeWidth="1.35" strokeLinecap="round" />
      </svg>
    ),
  },
  {
    id: "system",
    group: "工作区与系统",
    label: "工作区与关于",
    description: "管理默认工作区目录、本地缓存清理、诊断日志导出与软件更新。",
    keywords: "工作区 缓存 日志 隐私 更新 版本 关于 workspace system about",
    icon: (
      <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M2.2 4.5a1 1 0 0 1 1-1h3l1.4 1.6h5.2a1 1 0 0 1 1 1v6.2a1 1 0 0 1-1 1H3.2a1 1 0 0 1-1-1V4.5z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
      </svg>
    ),
  },
];

const NAV_GROUPS = ["账户与权益", "AI 与协作", "工作台与编辑", "工作区与系统"] as const;

export function SettingsModal({
  onClose,
  initialTab = "models",
}: {
  onClose: () => void;
  initialTab?: SettingsTabId;
}) {
  const [activeTab, setActiveTab] = useState<SettingsTabId>(initialTab);
  const [search, setSearch] = useState("");

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  const trimmed = search.trim().toLowerCase();
  const visibleItems = useMemo(() => {
    if (!trimmed) return NAV_ITEMS;
    return NAV_ITEMS.filter(
      (item) =>
        item.label.toLowerCase().includes(trimmed)
        || item.description.toLowerCase().includes(trimmed)
        || item.keywords.toLowerCase().includes(trimmed)
        || item.group.toLowerCase().includes(trimmed),
    );
  }, [trimmed]);

  const activeMeta = NAV_ITEMS.find((it) => it.id === activeTab) ?? NAV_ITEMS[2];

  const renderContent = () => {
    switch (activeTab) {
      case "account":
        return <AccountSettingsView />;
      case "billing":
        return <BillingSettingsView onNavigateToAccount={() => setActiveTab("account")} />;
      case "models":
        return <ModelConfig onClose={onClose} embedded />;
      case "agent":
        return <AgentRulesSettingsView />;
      case "general":
        return <GeneralAppearanceSettingsView />;
      case "editor":
        return <EditorPrefsSettingsView />;
      case "shortcuts":
        return <ShortcutsSettingsView />;
      case "system":
        return <WorkspaceSystemSettingsView />;
    }
  };

  return (
    <div className="settings-overlay" onClick={onClose}>
      <div
        className="settings-modal"
        role="dialog"
        aria-modal="true"
        aria-label="设置"
        onClick={(e) => e.stopPropagation()}
      >
        <aside className="settings-nav" aria-label="设置分类">
          <div className="settings-nav-hd">
            <span className="settings-nav-brand">设置</span>
            <div className="settings-nav-search">
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <circle cx="7.2" cy="7.2" r="4.6" stroke="currentColor" strokeWidth="1.5" />
                <path d="M10.8 10.8L13.8 13.8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="搜索设置项…"
                aria-label="搜索设置项"
              />
            </div>
          </div>

          <div className="settings-nav-list">
            {visibleItems.length === 0 ? (
              <div className="settings-nav-empty">无匹配设置项</div>
            ) : (
              NAV_GROUPS.map((groupName) => {
                const items = visibleItems.filter((it) => it.group === groupName);
                if (items.length === 0) return null;
                return (
                  <div key={groupName} className="settings-nav-group">
                    <div className="settings-nav-group-label">{groupName}</div>
                    {items.map((item) => {
                      const isActive = item.id === activeTab;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          className={`settings-nav-item${isActive ? " active" : ""}`}
                          aria-current={isActive ? "page" : undefined}
                          onClick={() => setActiveTab(item.id)}
                        >
                          <span className="settings-nav-ico">{item.icon}</span>
                          <span className="settings-nav-lbl">{item.label}</span>
                          {item.live && (
                            <span
                              className="settings-live-dot"
                              title="已接入真实配置"
                              aria-label="已接入"
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                );
              })
            )}
          </div>

          <div className="settings-nav-foot">
            <span>Binder Desktop</span>
            <span className="settings-mono">v0.2.0</span>
          </div>
        </aside>

        <main className="settings-main">
          <header className="settings-main-hd">
            <div className="settings-main-titles">
              <div className="settings-main-title-row">
                <h2 className="settings-main-title">{activeMeta.label}</h2>
                {!activeMeta.live && <span className="settings-pill">占位预览</span>}
              </div>
              <p className="settings-main-desc">{activeMeta.description}</p>
            </div>
            <button
              type="button"
              className="settings-close"
              onClick={onClose}
              aria-label="关闭设置"
              title="关闭 (Esc)"
            >
              ×
            </button>
          </header>

          <div className="settings-main-body">{renderContent()}</div>
        </main>
      </div>
    </div>
  );
}
