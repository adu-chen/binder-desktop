import { useEffect, useState } from "react";
import { Dialog } from "../ui/Dialog";
import {
  formatShortcut,
  listCommands,
  subscribeCommandRegistry,
  type CommandCategory,
  type CommandDef,
} from "../../services/commandRegistry";

const CATEGORY_META: readonly { id: CommandCategory; label: string }[] = [
  { id: "file", label: "文件" },
  { id: "edit", label: "编辑" },
  { id: "view", label: "视图" },
  { id: "navigation", label: "导航" },
  { id: "editor", label: "编辑器" },
  { id: "window", label: "窗口" },
  { id: "help", label: "帮助" },
];

export interface ShortcutHelpDialogProps {
  open: boolean;
  onClose: () => void;
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-017-RB-SYS-SYS-UI-BRIDGE-101
 * type:     RB
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-017
 * boundary: in=ShortcutHelpDialogProps | out=DynamicShortcutHelpDialogView | does_not=own_db_truth | consumer=BR-SYS-DATA-017
 */
/** SYS-IC-01 · 快捷键速查弹窗（Mod+/）：完全从 CommandRegistry 动态派生，零硬编码。 */
export function ShortcutHelpDialog({ open, onClose }: ShortcutHelpDialogProps) {
  const [commands, setCommands] = useState<CommandDef[]>(() => listCommands());

  useEffect(() => {
    if (!open) return;
    setCommands(listCommands());
    return subscribeCommandRegistry(() => {
      setCommands(listCommands());
    });
  }, [open]);

  if (!open) return null;

  const withShortcuts = commands.filter((cmd) => Boolean(cmd.shortcut));
  const groups = CATEGORY_META.map((cat) => ({
    ...cat,
    items: withShortcuts
      .filter((cmd) => (cmd.category ?? "help") === cat.id)
      .sort((a, b) => a.label.localeCompare(b.label, "zh-Hans-CN")),
  })).filter((g) => g.items.length > 0);

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="快捷键速查"
      description="以下快捷键由当前已挂载功能自动生成，按 Esc 关闭。"
    >
      <div className="shortcut-help-groups" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        {groups.length === 0 ? (
          <div style={{ fontSize: 12, color: "var(--ink-4)" }}>当前界面暂无已注册的快捷键。</div>
        ) : (
          groups.map((group) => (
            <section key={group.id} aria-label={group.label}>
              <div
                style={{
                  fontSize: 11,
                  fontWeight: 600,
                  color: "var(--ink-4)",
                  marginBottom: 6,
                  letterSpacing: "0.02em",
                }}
              >
                {group.label}
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                {group.items.map((cmd) => (
                  <div
                    key={cmd.id}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      gap: 12,
                      padding: "5px 8px",
                      borderRadius: "var(--r-xs)",
                      background: "var(--bg-card)",
                      border: "0.5px solid var(--rule)",
                      fontSize: 12,
                    }}
                  >
                    <span style={{ color: "var(--ink)" }}>{cmd.label}</span>
                    <kbd
                      style={{
                        fontFamily: "var(--font-mono, ui-monospace, monospace)",
                        fontSize: 11,
                        padding: "2px 6px",
                        borderRadius: "var(--r-xs)",
                        background: "var(--bg-overlay)",
                        color: "var(--ink-2)",
                        border: "0.5px solid var(--rule-strong)",
                      }}
                    >
                      {formatShortcut(cmd.shortcut)}
                    </kbd>
                  </div>
                ))}
              </div>
            </section>
          ))
        )}
      </div>
    </Dialog>
  );
}
