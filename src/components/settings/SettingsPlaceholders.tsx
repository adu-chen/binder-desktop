import { useEffect, useMemo, useState, type ReactNode } from "react";
import packageJson from "../../../package.json";
import {
  formatShortcut,
  listCommands,
  subscribeCommandRegistry,
  type CommandCategory,
  type CommandDef,
} from "../../services/commandRegistry";
import { entTelemetryGetOptIn, entTelemetrySetOptIn } from "../../services/entService";
import {
  setThemePreference,
  useThemePreference,
  type ThemePreference,
} from "../../store/themeStore";

/** 应用版本号单一真值源（同步自 package.json / tauri.conf.json）。 */
export const APP_VERSION = `v${packageJson.version}`;

const SHORTCUT_CATEGORY_META: readonly { id: CommandCategory; label: string }[] = [
  { id: "file", label: "文件" },
  { id: "edit", label: "编辑" },
  { id: "view", label: "视图" },
  { id: "navigation", label: "导航" },
  { id: "editor", label: "编辑器" },
  { id: "window", label: "窗口" },
  { id: "help", label: "帮助" },
];

/**
 * @GOV
 * codes:    UTIL-SYS-SYS-ACTION-BUS-028
 * type:     UTIL
 * chain:    SYS-ACTION-BUS
 * rules:    []
 * boundary: in=SettingCardProps | out=SettingCardSurface | does_not=own_decision
 */
export function SettingCard({
  title,
  description,
  badge,
  children,
}: {
  title: string;
  description?: string;
  badge?: string;
  children: ReactNode;
}) {
  return (
    <section className="settings-card">
      <div className="settings-card-hd">
        <div className="settings-card-titles">
          <h3 className="settings-card-title">{title}</h3>
          {description && <p className="settings-card-desc">{description}</p>}
        </div>
        {badge && <span className="settings-pill">{badge}</span>}
      </div>
      <div className="settings-card-body">{children}</div>
    </section>
  );
}

/**
 * @GOV
 * codes:    UTIL-SYS-SYS-ACTION-BUS-029
 * type:     UTIL
 * chain:    SYS-ACTION-BUS
 * rules:    []
 * boundary: in=SettingRowProps | out=SettingRowSurface | does_not=own_decision
 */
export function SettingRow({
  label,
  hint,
  control,
}: {
  label: string;
  hint?: string;
  control: ReactNode;
}) {
  return (
    <div className="settings-row">
      <div className="settings-row-info">
        <span className="settings-row-label">{label}</span>
        {hint && <span className="settings-row-hint">{hint}</span>}
      </div>
      <div className="settings-row-ctrl">{control}</div>
    </div>
  );
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-016-RB-SYS-SYS-UI-BRIDGE-016
 * type:     RB
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-016
 * boundary: in=GeneralAppearanceProps | out=GeneralAppearanceSurface | does_not=own_db_truth
 */
export function GeneralAppearanceSettingsView() {
  const themePreference = useThemePreference();
  return (
    <div className="settings-stack">
      <SettingCard
        title="外观与主题"
        description="自定义 Binder 工作台的纸感主题与深浅色外观。"
      >
        <SettingRow
          label="界面主题"
          hint="默认跟随系统；深色下文档纸张自动柔化，仍可在「视图 → 页面背景颜色」单独调整"
          control={
            <select
              className="settings-select"
              value={themePreference}
              onChange={(event) => setThemePreference(event.target.value as ThemePreference)}
              aria-label="界面主题"
            >
              <option value="system">跟随系统（默认）</option>
              <option value="light">浅色 · 暖纸</option>
              <option value="dark">深色 · 墨夜</option>
            </select>
          }
        />
      </SettingCard>
    </div>
  );
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-016-RB-SYS-SYS-UI-BRIDGE-018
 * type:     RB
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-016
 * boundary: in=ShortcutsSettingsProps | out=ShortcutsSettingsSurface | does_not=own_db_truth
 */
export function ShortcutsSettingsView() {
  const [query, setQuery] = useState("");
  const [commands, setCommands] = useState<CommandDef[]>(() => listCommands());

  useEffect(() => {
    setCommands(listCommands());
    return subscribeCommandRegistry(() => {
      setCommands(listCommands());
    });
  }, []);

  const q = query.trim().toLowerCase();

  const groups = useMemo(() => {
    // DEF-R2-P3-01: a cheat sheet must list one row per key chord. Multiple scoped commands
    // may bind the same shortcut (e.g. editor 复制 vs preview 复制所选内容); keep the highest
    // priority one and, on ties, the shortest label.
    const byShortcut = new Map<string, CommandDef>();
    for (const cmd of commands) {
      if (!cmd.shortcut) continue;
      const formatted = formatShortcut(cmd.shortcut);
      if (!formatted) continue;
      const current = byShortcut.get(formatted);
      if (!current) {
        byShortcut.set(formatted, cmd);
        continue;
      }
      const currentPriority = current.priority ?? 0;
      const candidatePriority = cmd.priority ?? 0;
      if (
        candidatePriority > currentPriority
        || (candidatePriority === currentPriority && cmd.label.length < current.label.length)
      ) {
        byShortcut.set(formatted, cmd);
      }
    }
    const withShortcuts = Array.from(byShortcut.values());
    return SHORTCUT_CATEGORY_META.map((cat) => {
      const items = withShortcuts
        .filter((cmd) => (cmd.category ?? "help") === cat.id)
        .map((cmd) => ({
          id: cmd.id,
          label: cmd.label,
          formatted: formatShortcut(cmd.shortcut) ?? "",
        }))
        .filter(
          (item) =>
            !q
            || item.label.toLowerCase().includes(q)
            || item.formatted.toLowerCase().includes(q)
            || item.id.toLowerCase().includes(q)
            || cat.label.toLowerCase().includes(q),
        )
        .sort((a, b) => a.label.localeCompare(b.label, "zh-Hans-CN"));
      return { id: cat.id, group: cat.label, items };
    }).filter((g) => g.items.length > 0);
  }, [commands, q]);

  return (
    <div className="settings-stack">
      <div className="settings-inline-search">
        <input
          type="text"
          className="settings-input"
          style={{ width: "100%" }}
          placeholder="搜索快捷键或操作名称…"
          aria-label="搜索快捷键"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      {groups.length === 0 ? (
        <div className="settings-empty">
          {q ? `未匹配到包含「${query}」的快捷键` : "当前界面暂无已注册的快捷键"}
        </div>
      ) : (
        groups.map((g) => (
          <SettingCard key={g.id} title={g.group}>
            {g.items.map((it) => (
              <SettingRow
                key={it.id}
                label={it.label}
                control={
                  <span className="settings-kbd-group">
                    <kbd className="settings-kbd">{it.formatted}</kbd>
                  </span>
                }
              />
            ))}
          </SettingCard>
        ))
      )}
    </div>
  );
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-016-RB-SYS-SYS-UI-BRIDGE-019
 * type:     RB
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-016
 * boundary: in=WorkspaceSystemSettingsProps | out=WorkspaceSystemSettingsSurface | does_not=own_db_truth
 */
export function WorkspaceSystemSettingsView() {
  const [telemetryOptIn, setTelemetryOptIn] = useState(false);
  const [telemetrySaving, setTelemetrySaving] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || !("__TAURI_INTERNALS__" in window)) return;
    void entTelemetryGetOptIn()
      .then((enabled) => setTelemetryOptIn(Boolean(enabled)))
      .catch(() => setTelemetryOptIn(false));
  }, []);

  const toggleTelemetry = async (next: boolean) => {
    setTelemetrySaving(true);
    try {
      if (typeof window !== "undefined" && "__TAURI_INTERNALS__" in window) {
        const persisted = await entTelemetrySetOptIn(next);
        setTelemetryOptIn(Boolean(persisted));
      } else {
        setTelemetryOptIn(next);
      }
    } catch {
      /* 遥测偏好保存失败不阻断设置页 */
    } finally {
      setTelemetrySaving(false);
    }
  };

  return (
    <div className="settings-stack">
      <SettingCard
        title="诊断与隐私遥测"
        description="严格遵循默认关闭（Strict Opt-in）：未手动开启前零网络上报；开启后仅上报脱敏计数、耗时与错误码，严禁包含任何文档正文、Prompt、密钥或宿主机路径。"
        badge={telemetryOptIn ? "已开启" : "默认关闭"}
      >
        <SettingRow
          label="匿名诊断遥测（Strict Opt-in）"
          hint="帮助持续改进 Agent 稳定性、缓存命中率与格式兼容性；断网静默降级，随时可关闭。"
          control={
            <label style={{ display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
              <input
                type="checkbox"
                aria-label="匿名诊断遥测（Strict Opt-in）"
                checked={telemetryOptIn}
                disabled={telemetrySaving}
                onChange={(e) => void toggleTelemetry(e.target.checked)}
              />
              <span>{telemetryOptIn ? "开启" : "关闭"}</span>
            </label>
          }
        />
      </SettingCard>

      <SettingCard title="关于 Binder">
        <SettingRow
          label="当前版本"
          hint="Binder Desktop · AI 原生多格式文档写作工作台"
          control={<span className="settings-mono">{APP_VERSION}</span>}
        />
      </SettingCard>
    </div>
  );
}
