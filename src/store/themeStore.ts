/**
 * 全局主题（外观）偏好：system / light / dark。
 *
 * 单一开关：`document.documentElement[data-theme]`，所有颜色由 `src/styles.css` 的
 * `:root` / `html[data-theme="dark"]` 两套令牌承接，组件不感知主题。
 *
 * - 默认 `system`，跟随 `prefers-color-scheme` 实时切换；
 * - 偏好持久化到 `localStorage["binder.ui.theme"]`；
 * - 首屏由 `index.html` 内联脚本先落 `data-theme`，避免 WebView 白闪；
 * - 深色下文档纸张默认柔化（`--page-paper`），用户仍可在「视图 → 页面背景颜色」
 *   的既有渠道里覆盖，不另开并行入口。
 */
import { useSyncExternalStore } from "react";

export type ThemePreference = "system" | "light" | "dark";
export type ResolvedTheme = "light" | "dark";

const STORAGE_KEY = "binder.ui.theme";
const DARK_QUERY = "(prefers-color-scheme: dark)";

function isPreference(value: unknown): value is ThemePreference {
  return value === "system" || value === "light" || value === "dark";
}

function safeStorageGet(): string | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function readPreference(): ThemePreference {
  const raw = safeStorageGet();
  return isPreference(raw) ? raw : "system";
}

function darkQuery(): MediaQueryList | null {
  try {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return null;
    return window.matchMedia(DARK_QUERY);
  } catch {
    return null;
  }
}

function systemTheme(): ResolvedTheme {
  return darkQuery()?.matches ? "dark" : "light";
}

/**
 * @GOV
 * codes:    UTIL-SYS-SYS-ACTION-BUS-023
 * type:     UTIL
 * chain:    SYS-ACTION-BUS
 * rules:    []
 * boundary: in=ThemePreferenceAndSystemMode | out=ResolvedTheme | does_not=own_decision
 */
export function resolveTheme(pref: ThemePreference): ResolvedTheme {
  return pref === "system" ? systemTheme() : pref;
}

let preference: ThemePreference = readPreference();
let resolved: ResolvedTheme = resolveTheme(preference);
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function applyResolvedTheme(): void {
  resolved = resolveTheme(preference);
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.setAttribute("data-theme", resolved);
  root.style.colorScheme = resolved;
  // CSS 尚未加载时的底色兜底（index.html 内联脚本已做一次，这里保证运行期同步）。
  root.style.backgroundColor = resolved === "dark" ? "#171916" : "#F7F5EF";
  // 同步 macOS 原生标题栏/交通灯的外观；浏览器或未注入 IPC 时静默失败。
  void import("@tauri-apps/api/window")
    .then(({ getCurrentWindow }) => getCurrentWindow().setTheme(resolved))
    .catch(() => {});
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-014-QUERY-SYS-SYS-UI-BRIDGE-016
 * type:     QUERY
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-014
 * boundary: in=NoInput | out=ThemePreference | does_not=own_db_truth | consumer=BR-SYS-DATA-014
 */
export function getThemePreference(): ThemePreference {
  return preference;
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-014-QUERY-SYS-SYS-UI-BRIDGE-017
 * type:     QUERY
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-014
 * boundary: in=NoInput | out=ResolvedTheme | does_not=own_db_truth | consumer=BR-SYS-DATA-014
 */
export function getResolvedTheme(): ResolvedTheme {
  return resolved;
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-014-EFFECT-SYS-SYS-UI-BRIDGE-032
 * type:     EFFECT
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-014
 * boundary: in=ThemePreference | out=ThemePreferenceSet | effect=memory | does_not=own_db_truth | consumer=BR-SYS-DATA-014
 */
export function setThemePreference(next: ThemePreference): void {
  if (!isPreference(next) || next === preference) return;
  preference = next;
  try {
    localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // 无痕/受限环境忽略写入失败，内存态仍然生效。
  }
  applyResolvedTheme();
  emit();
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-014-EFFECT-SYS-SYS-UI-BRIDGE-033
 * type:     EFFECT
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-014
 * boundary: in=ThemeListener | out=UnsubscribeCallback | effect=memory | does_not=own_db_truth | consumer=BR-SYS-DATA-014
 */
export function subscribeTheme(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-014-RB-SYS-SYS-UI-BRIDGE-008
 * type:     RB
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-014
 * boundary: in=NoInput | out=ThemePreference | does_not=own_db_truth | consumer=BR-SYS-DATA-014
 */
export function useThemePreference(): ThemePreference {
  return useSyncExternalStore(subscribeTheme, getThemePreference, getThemePreference);
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-014-RB-SYS-SYS-UI-BRIDGE-009
 * type:     RB
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-014
 * boundary: in=NoInput | out=ResolvedTheme | does_not=own_db_truth | consumer=BR-SYS-DATA-014
 */
export function useResolvedTheme(): ResolvedTheme {
  return useSyncExternalStore(subscribeTheme, getResolvedTheme, getResolvedTheme);
}

// 系统外观变化只在「跟随系统」时影响解析结果；其他偏好下仅同步一次缓存。
let systemBindingBound = false;
function bindSystemAppearance(): void {
  if (systemBindingBound) return;
  const query = darkQuery();
  if (!query) return;
  systemBindingBound = true;
  const onChange = () => {
    if (preference !== "system") return;
    applyResolvedTheme();
    emit();
  };
  if (typeof query.addEventListener === "function") query.addEventListener("change", onChange);
  else if (typeof query.addListener === "function") query.addListener(onChange);
}

applyResolvedTheme();
bindSystemAppearance();
