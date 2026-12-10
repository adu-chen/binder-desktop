import { useEffect, useMemo, useRef, useState } from "react";
import { Dialog } from "../ui/Dialog";
import {
  executeCommand,
  formatShortcut,
  isImeComposing,
  listCommands,
  subscribeCommandRegistry,
  type CommandCategory,
  type CommandDef,
} from "../../services/commandRegistry";

const CATEGORY_LABELS: Record<CommandCategory, string> = {
  file: "文件",
  edit: "编辑",
  view: "视图",
  navigation: "导航",
  editor: "编辑器",
  window: "窗口",
  help: "帮助",
};

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
}

function isPaletteExecutable(cmd: CommandDef): boolean {
  if (cmd.id === "view.command_palette") return false;
  // 仅收录可无右键上下文独立执行的命令（排除依赖右键 target 的 surface 专用命令）。
  if (cmd.contextMenus && cmd.contextMenus.length > 0 && !cmd.nativeMenu && !cmd.shortcut) {
    return false;
  }
  const ctx = { activeElement: typeof document !== "undefined" ? document.activeElement : null };
  if (cmd.when && !cmd.when(ctx)) return false;
  if (cmd.disabled && cmd.disabled(ctx)) return false;
  return true;
}

/**
 * SYS-IC-04 · 命令面板（Mod+Shift+P）：
 * 完全从 CommandRegistry 动态派生当前可执行命令，支持关键词过滤与键盘导航，零占位。
 * @GOV
 * codes:    BR-SYS-DATA-017-RB-SYS-SYS-UI-BRIDGE-126
 * type:     RB
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-017
 * boundary: in=CommandPaletteProps | out=DynamicCommandPaletteDialogView | does_not=own_db_truth | consumer=BR-SYS-DATA-017
 */
export function CommandPalette({ open, onClose }: CommandPaletteProps) {
  const [commands, setCommands] = useState<CommandDef[]>(() => listCommands());
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setCursor(0);
    setCommands(listCommands());
    return subscribeCommandRegistry(() => {
      setCommands(listCommands());
    });
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const eligible = commands.filter(isPaletteExecutable);
    const matched = q
      ? eligible.filter((cmd) => {
          const catLabel = cmd.category ? CATEGORY_LABELS[cmd.category] : "";
          return (
            cmd.label.toLowerCase().includes(q) ||
            cmd.id.toLowerCase().includes(q) ||
            catLabel.toLowerCase().includes(q)
          );
        })
      : eligible;
    return matched.sort((a, b) => a.label.localeCompare(b.label, "zh-Hans-CN"));
  }, [commands, query]);

  useEffect(() => {
    setCursor((prev) => {
      if (filtered.length === 0) return 0;
      return Math.min(prev, filtered.length - 1);
    });
  }, [filtered.length]);

  if (!open) return null;

  const runCommand = (cmd: CommandDef) => {
    onClose();
    void executeCommand(cmd.id);
  };

  const onInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (isImeComposing(event.nativeEvent)) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      if (filtered.length > 0) setCursor((prev) => (prev + 1) % filtered.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      if (filtered.length > 0) setCursor((prev) => (prev - 1 + filtered.length) % filtered.length);
    } else if (event.key === "Home") {
      event.preventDefault();
      setCursor(0);
    } else if (event.key === "End") {
      event.preventDefault();
      if (filtered.length > 0) setCursor(filtered.length - 1);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const chosen = filtered[cursor];
      if (chosen) runCommand(chosen);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      ariaLabel="命令面板"
      initialFocusRef={inputRef}
      panelStyle={{ width: "min(520px, calc(100vw - 32px))", padding: 12 }}
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setCursor(0);
          }}
          onKeyDown={onInputKeyDown}
          placeholder="输入命令名称或快捷键功能…"
          aria-label="搜索命令"
          style={{
            width: "100%",
            boxSizing: "border-box",
            padding: "8px 10px",
            borderRadius: "var(--r-xs)",
            border: "1px solid var(--rule-strong)",
            background: "var(--bg-card)",
            color: "var(--ink)",
            fontSize: 13,
            outline: "none",
          }}
        />
        <div
          role="listbox"
          aria-label="可用命令列表"
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 2,
            maxHeight: 320,
            overflowY: "auto",
          }}
        >
          {filtered.length === 0 ? (
            <div style={{ padding: "12px 8px", fontSize: 12, color: "var(--ink-4)", textAlign: "center" }}>
              未找到匹配的可用命令
            </div>
          ) : (
            filtered.map((cmd, idx) => {
              const active = idx === cursor;
              const catLabel = cmd.category ? CATEGORY_LABELS[cmd.category] : undefined;
              const shortcutText = formatShortcut(cmd.shortcut);
              return (
                <button
                  key={cmd.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onMouseEnter={() => setCursor(idx)}
                  onClick={() => runCommand(cmd)}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    gap: 12,
                    width: "100%",
                    padding: "7px 10px",
                    border: "none",
                    borderRadius: "var(--r-xs)",
                    background: active ? "var(--bg-overlay)" : "transparent",
                    color: "var(--ink)",
                    fontSize: 12,
                    cursor: "pointer",
                    textAlign: "left",
                  }}
                >
                  <span style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                    {catLabel && (
                      <span style={{ fontSize: 11, color: "var(--ink-4)", flexShrink: 0 }}>
                        {catLabel}
                      </span>
                    )}
                    <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {cmd.label}
                    </span>
                  </span>
                  {shortcutText && (
                    <kbd
                      style={{
                        fontFamily: "var(--font-mono, ui-monospace, monospace)",
                        fontSize: 11,
                        padding: "1px 6px",
                        borderRadius: "var(--r-xs)",
                        background: "var(--bg-card)",
                        color: "var(--ink-2)",
                        border: "0.5px solid var(--rule-strong)",
                        flexShrink: 0,
                      }}
                    >
                      {shortcutText}
                    </kbd>
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>
    </Dialog>
  );
}
