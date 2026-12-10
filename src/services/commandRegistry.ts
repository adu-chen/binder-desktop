/**
 * SYS-IC-01 · 声明式命令注册表、快捷键分发、自动汇聚右键菜单与原生菜单状态同步。
 *
 * 定位：与 `uiCommandRegistry.ts`（Agent 纯视图白名单总线，X-FORBID-012）解耦，
 * 专职承接人类交互 Chrome（系统菜单栏、全局/面板快捷键、各业务面右键菜单、快捷键速查）。
 * 不持有权威业务状态（X-FORBID-007）：启停/勾选/可见性均由回调按既有投影实时求值。
 */

import { invoke } from "@tauri-apps/api/core";
import type { ContextMenuEntry, ContextMenuItem } from "../components/ui/ContextMenu";

export type MenuSurfaceId =
  | "fileTree.file"
  | "fileTree.folder"
  | "fileTree.empty"
  | "tabBar.tab"
  | "tabBar.empty"
  | "editor.richtext"
  | "editor.table"
  | "editor.image"
  | "editor.plaintext"
  | "editor.sheet"
  | "editor.pptx"
  | "editor.html"
  | "preview.content"
  | "agent.message"
  | "agent.codeblock"
  | "agent.session"
  | "diff.card";

export type CommandScope =
  | "global"
  | "workbench"
  | "editor"
  | "sheet"
  | "pptx"
  | "html"
  | "plaintext"
  | "preview"
  | "fileTree"
  | "agent"
  | "dialog";

export type CommandCategory =
  | "file"
  | "edit"
  | "view"
  | "window"
  | "navigation"
  | "editor"
  | "help";

export interface CommandContext {
  activeSurface?: MenuSurfaceId;
  activeScope?: CommandScope;
  target?: unknown;
  activeElement?: Element | null;
  readOnly?: boolean;
  [key: string]: unknown;
}

export interface ContextMenuMount {
  surface: MenuSurfaceId;
  group: string;
  order: number;
  /** 若提供，则同一 surface + group 下相同 submenu 名自动归拢为一级子菜单。 */
  submenu?: string;
}

export interface CommandDef {
  id: string;
  label: string;
  category?: CommandCategory;
  /** 便携快捷键写法，如 "Mod+S"、"Mod+Shift+S"、"Mod+/"、"Mod+,"、"Mod+\\"。 */
  shortcut?: string;
  scope?: CommandScope;
  /** 同快捷键竞争时的优先级，越大越优先；缺省按 scope 派生。 */
  priority?: number;
  /** 为 true 时，焦点在普通输入控件内也允许全局快捷键触发（如 Mod+S、Mod+,、Mod+/）。 */
  allowInInput?: boolean;
  danger?: boolean;
  when?: (ctx: CommandContext) => boolean;
  disabled?: (ctx: CommandContext) => boolean;
  checked?: (ctx: CommandContext) => boolean;
  contextMenus?: readonly ContextMenuMount[];
  /** 是否参与 macOS 原生菜单栏状态同步。 */
  nativeMenu?: boolean;
  run: (ctx: CommandContext) => void | Promise<void>;
}

export interface ShortcutConflict {
  shortcut: string;
  scope: CommandScope;
  commandIds: string[];
}

export interface NativeMenuItemStatePatch {
  id: string;
  enabled?: boolean;
  checked?: boolean;
}

const SCOPE_DEFAULT_PRIORITY: Record<CommandScope, number> = {
  dialog: 100,
  sheet: 60,
  pptx: 60,
  html: 60,
  plaintext: 60,
  editor: 60,
  preview: 55,
  fileTree: 50,
  agent: 50,
  workbench: 20,
  global: 10,
};

interface RegisteredEntry {
  token: number;
  def: CommandDef;
}

/** 每个 commandId 维护注册栈：后挂载的局部覆盖前挂载的兜底，卸载时精准还原。 */
const commandStacks = new Map<string, RegisteredEntry[]>();
const registryListeners = new Set<() => void>();
let nextToken = 1;

function emitRegistryChange(): void {
  for (const listener of registryListeners) {
    listener();
  }
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-017-EFFECT-SYS-SYS-UI-BRIDGE-104
 * type:     EFFECT
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-017
 * boundary: in=RegistryListener | out=UnsubscribeCallback | effect=memory | does_not=own_db_truth | consumer=BR-SYS-DATA-017
 */
export function subscribeCommandRegistry(listener: () => void): () => void {
  registryListeners.add(listener);
  return () => {
    registryListeners.delete(listener);
  };
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-017-EFFECT-SYS-SYS-UI-BRIDGE-105
 * type:     EFFECT
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-017
 * boundary: in=CommandDef | out=UnregisterDisposer | effect=memory | does_not=own_db_truth | consumer=BR-SYS-DATA-017
 */
export function registerCommand(def: CommandDef): () => void {
  const token = nextToken++;
  const stack = commandStacks.get(def.id) ?? [];
  stack.push({ token, def });
  commandStacks.set(def.id, stack);
  emitRegistryChange();

  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    const current = commandStacks.get(def.id);
    if (!current) return;
    const idx = current.findIndex((entry) => entry.token === token);
    if (idx >= 0) {
      current.splice(idx, 1);
      if (current.length === 0) {
        commandStacks.delete(def.id);
      }
      emitRegistryChange();
    }
  };
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-017-EFFECT-SYS-SYS-UI-BRIDGE-106
 * type:     EFFECT
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-017
 * boundary: in=CommandDefList | out=BatchUnregisterDisposer | effect=memory | does_not=own_db_truth | consumer=BR-SYS-DATA-017
 */
export function registerCommands(defs: readonly CommandDef[]): () => void {
  const disposers = defs.map((def) => registerCommand(def));
  return () => {
    for (let i = disposers.length - 1; i >= 0; i -= 1) {
      disposers[i]();
    }
  };
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-017-EFFECT-SYS-SYS-UI-BRIDGE-107
 * type:     EFFECT
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-017
 * boundary: in=CommandId | out=RegistryUpdated | effect=memory | does_not=own_db_truth | consumer=BR-SYS-DATA-017
 */
export function unregisterCommand(id: string): void {
  if (commandStacks.delete(id)) {
    emitRegistryChange();
  }
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-017-QUERY-SYS-SYS-UI-BRIDGE-108
 * type:     QUERY
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-017
 * boundary: in=CommandId | out=ActiveCommandDefOrUndefined | does_not=own_db_truth | consumer=BR-SYS-DATA-017
 */
export function getCommand(id: string): CommandDef | undefined {
  const stack = commandStacks.get(id);
  if (!stack || stack.length === 0) return undefined;
  return stack[stack.length - 1].def;
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-017-QUERY-SYS-SYS-UI-BRIDGE-109
 * type:     QUERY
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-017
 * boundary: in=NoInput | out=ActiveCommandDefList | does_not=own_db_truth | consumer=BR-SYS-DATA-017
 */
export function listCommands(): CommandDef[] {
  const result: CommandDef[] = [];
  for (const stack of commandStacks.values()) {
    if (stack.length > 0) {
      result.push(stack[stack.length - 1].def);
    }
  }
  return result;
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-017-EFFECT-SYS-SYS-UI-BRIDGE-110
 * type:     EFFECT
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-017
 * boundary: in=NoInput | out=RegistryClearedForTest | effect=memory | does_not=own_db_truth | consumer=BR-SYS-DATA-017
 */
export function resetCommandRegistryForTest(): void {
  commandStacks.clear();
  pendingNativeMenuPatches.clear();
  if (nativeMenuSyncTimer) {
    clearTimeout(nativeMenuSyncTimer);
    nativeMenuSyncTimer = null;
  }
  emitRegistryChange();
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-017-QUERY-SYS-SYS-UI-BRIDGE-111
 * type:     QUERY
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-017
 * boundary: in=NavigatorPlatform | out=IsMacBoolean | does_not=mutate_state | consumer=BR-SYS-DATA-017
 */
export function isMacPlatform(): boolean {
  if (typeof navigator === "undefined") return true;
  const platform =
    (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform ??
    navigator.platform ??
    navigator.userAgent ??
    "";
  return /mac|iphone|ipad|ipod/i.test(platform);
}

interface ParsedShortcut {
  mod: boolean;
  ctrl: boolean;
  alt: boolean;
  shift: boolean;
  key: string;
}

function normalizeKeyToken(raw: string): string {
  const trimmed = raw.trim();
  const lower = trimmed.toLowerCase();
  if (lower === "esc") return "escape";
  if (lower === "space" || trimmed === " ") return " ";
  if (lower === "plus") return "+";
  if (lower === "comma") return ",";
  if (lower === "slash") return "/";
  if (lower === "backslash") return "\\";
  return lower;
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-017-QUERY-SYS-SYS-UI-BRIDGE-112
 * type:     QUERY
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-017
 * boundary: in=ShortcutString | out=ParsedShortcutOrNull | does_not=mutate_state | consumer=BR-SYS-DATA-017
 */
export function parseShortcut(shortcut: string): ParsedShortcut | null {
  if (!shortcut.trim()) return null;
  const parts = shortcut.split("+").map((p) => p.trim()).filter(Boolean);
  if (parts.length === 0) return null;
  const parsed: ParsedShortcut = { mod: false, ctrl: false, alt: false, shift: false, key: "" };
  for (let i = 0; i < parts.length; i += 1) {
    const token = parts[i].toLowerCase();
    if (i < parts.length - 1) {
      if (token === "mod" || token === "cmdorctrl" || token === "cmd" || token === "meta") {
        parsed.mod = true;
      } else if (token === "ctrl" || token === "control") {
        parsed.ctrl = true;
      } else if (token === "alt" || token === "option" || token === "opt") {
        parsed.alt = true;
      } else if (token === "shift") {
        parsed.shift = true;
      } else {
        return null;
      }
    } else {
      parsed.key = normalizeKeyToken(parts[i]);
    }
  }
  return parsed.key ? parsed : null;
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-017-QUERY-SYS-SYS-UI-BRIDGE-113
 * type:     QUERY
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-017
 * boundary: in=ShortcutString | out=CanonicalShortcutOrNull | does_not=mutate_state | consumer=BR-SYS-DATA-017
 */
export function canonicalizeShortcut(shortcut: string): string | null {
  const parsed = parseShortcut(shortcut);
  if (!parsed) return null;
  const parts: string[] = [];
  if (parsed.mod) parts.push("Mod");
  if (parsed.ctrl) parts.push("Ctrl");
  if (parsed.alt) parts.push("Alt");
  if (parsed.shift) parts.push("Shift");
  parts.push(parsed.key.length === 1 ? parsed.key.toUpperCase() : parsed.key);
  return parts.join("+");
}

/**
 * 统一平台快捷键文案派生：macOS 显示 ⌘/⇧/⌥/⌃，非 macOS 显示 Ctrl+Shift+Alt。
 * @GOV
 * codes:    BR-SYS-DATA-017-QUERY-SYS-SYS-UI-BRIDGE-114
 * type:     QUERY
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-017
 * boundary: in=ShortcutStringAndPlatform | out=DisplayShortcutLabel | does_not=mutate_state | consumer=BR-SYS-DATA-017
 */
export function formatShortcut(
  shortcut?: string,
  platform: "mac" | "other" = isMacPlatform() ? "mac" : "other",
): string | undefined {
  if (!shortcut) return undefined;
  const parsed = parseShortcut(shortcut);
  if (!parsed) return shortcut;

  const displayKey = (() => {
    switch (parsed.key) {
      case "escape":
        return "Esc";
      case "enter":
        return platform === "mac" ? "↩" : "Enter";
      case "backspace":
        return platform === "mac" ? "⌫" : "Backspace";
      case "delete":
        return platform === "mac" ? "⌦" : "Del";
      case "arrowup":
        return "↑";
      case "arrowdown":
        return "↓";
      case "arrowleft":
        return "←";
      case "arrowright":
        return "→";
      case " ":
        return "Space";
      default:
        return parsed.key.length === 1 ? parsed.key.toUpperCase() : parsed.key.toUpperCase();
    }
  })();

  if (platform === "mac") {
    let prefix = "";
    if (parsed.ctrl) prefix += "⌃";
    if (parsed.alt) prefix += "⌥";
    if (parsed.shift) prefix += "⇧";
    if (parsed.mod) prefix += "⌘";
    return `${prefix}${displayKey}`;
  }

  const parts: string[] = [];
  if (parsed.mod || parsed.ctrl) parts.push("Ctrl");
  if (parsed.alt) parts.push("Alt");
  if (parsed.shift) parts.push("Shift");
  parts.push(displayKey);
  return parts.join("+");
}

function normalizeEventKey(event: KeyboardEvent): string {
  const key = event.key;
  if (key.length === 1) return key.toLowerCase();
  return normalizeKeyToken(key);
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-017-QUERY-SYS-SYS-UI-BRIDGE-115
 * type:     QUERY
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-017
 * boundary: in=ShortcutAndKeyboardEvent | out=MatchesBoolean | does_not=mutate_state | consumer=BR-SYS-DATA-017
 */
export function matchesShortcutEvent(
  shortcut: string,
  event: KeyboardEvent,
  platform: "mac" | "other" = isMacPlatform() ? "mac" : "other",
): boolean {
  const parsed = parseShortcut(shortcut);
  if (!parsed) return false;
  const eventKey = normalizeEventKey(event);
  if (eventKey !== parsed.key) return false;

  const isMac = platform === "mac";
  if (parsed.mod) {
    if (isMac) {
      if (!event.metaKey) return false;
      if (parsed.ctrl !== event.ctrlKey) return false;
    } else {
      if (!event.ctrlKey || event.metaKey) return false;
    }
  } else {
    if (event.metaKey) return false;
    if (parsed.ctrl !== event.ctrlKey) return false;
  }

  if (parsed.alt !== event.altKey) return false;
  if (parsed.shift !== event.shiftKey) return false;
  return true;
}

/**
 * IME 组合态统一守卫（P0-8）：避免中文/日文输入法选词期间误触快捷键。
 * @GOV
 * codes:    BR-SYS-DATA-017-GUARD-SYS-SYS-UI-BRIDGE-116
 * type:     GUARD
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-017
 * boundary: in=KeyboardEvent | out=IsComposingBoolean | does_not=own_db_truth | consumer=BR-SYS-DATA-017
 */
export function isImeComposing(event: KeyboardEvent): boolean {
  return Boolean(event.isComposing || event.keyCode === 229 || event.key === "Process");
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-017-QUERY-SYS-SYS-UI-BRIDGE-117
 * type:     QUERY
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-017
 * boundary: in=DomElementOrNull | out=IsEditableBoolean | does_not=mutate_state | consumer=BR-SYS-DATA-017
 */
export function isEditableElement(el: Element | null): boolean {
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) return true;
  if (el instanceof HTMLInputElement) {
    const type = (el.type || "text").toLowerCase();
    return ![
      "button",
      "checkbox",
      "color",
      "file",
      "hidden",
      "image",
      "radio",
      "range",
      "reset",
      "submit",
    ].includes(type);
  }
  if (el instanceof HTMLElement && el.isContentEditable) return true;
  return false;
}

/**
 * 纯文本原生输入框判定（不含 ProseMirror/富文本画布，用于右键原生拼写/粘贴菜单放行）。
 * @GOV
 * codes:    BR-SYS-DATA-017-QUERY-SYS-SYS-UI-BRIDGE-118
 * type:     QUERY
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-017
 * boundary: in=DomElementOrNull | out=IsNativeTextInputBoolean | does_not=mutate_state | consumer=BR-SYS-DATA-017
 */
export function isNativeTextInput(el: Element | null): boolean {
  if (!el) return false;
  if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled;
  if (el instanceof HTMLInputElement) {
    if (el.readOnly || el.disabled) return false;
    const type = (el.type || "text").toLowerCase();
    return ["text", "search", "url", "email", "password", "tel", "number"].includes(type);
  }
  return false;
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-017-API-SYS-SYS-UI-BRIDGE-119
 * type:     API
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-017
 * boundary: in=CommandIdAndContext | out=ExecutedBoolean | does_not=own_db_truth | consumer=BR-SYS-DATA-017
 */
export async function executeCommand(id: string, ctx: CommandContext = {}): Promise<boolean> {
  const def = getCommand(id);
  if (!def) return false;
  const mergedCtx: CommandContext = {
    activeElement: typeof document !== "undefined" ? document.activeElement : null,
    ...ctx,
  };
  if (def.when && !def.when(mergedCtx)) return false;
  if (def.disabled && def.disabled(mergedCtx)) return false;
  await def.run(mergedCtx);
  return true;
}

/**
 * @GOV
 * codes:    BR-SYS-DATA-017-QUERY-SYS-SYS-UI-BRIDGE-120
 * type:     QUERY
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-017
 * boundary: in=CommandDefList | out=ShortcutConflictList | does_not=own_db_truth | consumer=BR-SYS-DATA-017
 */
/** 静态/运行时同 scope 快捷键冲突检测：供 CI 单测守门。 */
export function detectShortcutConflicts(
  commands: readonly CommandDef[] = listCommands(),
): ShortcutConflict[] {
  const buckets = new Map<string, { shortcut: string; scope: CommandScope; ids: string[] }>();
  for (const cmd of commands) {
    if (!cmd.shortcut) continue;
    const canonical = canonicalizeShortcut(cmd.shortcut);
    if (!canonical) continue;
    const scope: CommandScope = cmd.scope ?? "global";
    const key = `${scope}::${canonical}`;
    const bucket = buckets.get(key) ?? { shortcut: canonical, scope, ids: [] };
    if (!bucket.ids.includes(cmd.id)) {
      bucket.ids.push(cmd.id);
    }
    buckets.set(key, bucket);
  }
  const conflicts: ShortcutConflict[] = [];
  for (const bucket of buckets.values()) {
    if (bucket.ids.length > 1) {
      conflicts.push({
        shortcut: bucket.shortcut,
        scope: bucket.scope,
        commandIds: bucket.ids,
      });
    }
  }
  return conflicts;
}

/**
 * 自动汇聚某业务面（surface）的右键菜单项：
 * 按 group 分组、组内按 order 排序、自动归拢同 submenu 子项、折叠空分隔线，
 * 并统一从 CommandDef 派生 shortcut 文案、disabled 与 checked 投影。
 * @GOV
 * codes:    BR-SYS-DATA-017-QUERY-SYS-SYS-UI-BRIDGE-121
 * type:     QUERY
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-017
 * boundary: in=MenuSurfaceIdAndContext | out=ResolvedContextMenuEntries | does_not=own_db_truth | consumer=BR-SYS-DATA-017
 */
export function resolveSurfaceMenu(
  surface: MenuSurfaceId,
  ctx: CommandContext = {},
): ContextMenuEntry[] {
  const mergedCtx: CommandContext = {
    activeSurface: surface,
    activeElement: typeof document !== "undefined" ? document.activeElement : null,
    ...ctx,
  };

  interface MountedItem {
    cmd: CommandDef;
    mount: ContextMenuMount;
  }

  const mounted: MountedItem[] = [];
  for (const cmd of listCommands()) {
    if (!cmd.contextMenus || cmd.contextMenus.length === 0) continue;
    for (const mount of cmd.contextMenus) {
      if (mount.surface !== surface) continue;
      if (cmd.when && !cmd.when(mergedCtx)) continue;
      mounted.push({ cmd, mount });
    }
  }

  if (mounted.length === 0) return [];

  // 保持 group 按其中最小 order 排序，组内按 order 升序
  const groupMap = new Map<string, MountedItem[]>();
  for (const item of mounted) {
    const list = groupMap.get(item.mount.group) ?? [];
    list.push(item);
    groupMap.set(item.mount.group, list);
  }

  const sortedGroups = Array.from(groupMap.entries())
    .map(([group, items]) => {
      items.sort((a, b) => a.mount.order - b.mount.order || a.cmd.id.localeCompare(b.cmd.id));
      const minOrder = items[0]?.mount.order ?? 0;
      return { group, minOrder, items };
    })
    .sort((a, b) => a.minOrder - b.minOrder || a.group.localeCompare(b.group));

  const entries: ContextMenuEntry[] = [];
  for (let g = 0; g < sortedGroups.length; g += 1) {
    const { group, items } = sortedGroups[g];
    const groupEntries: ContextMenuEntry[] = [];
    const submenuBuckets = new Map<string, ContextMenuItem[]>();
    const submenuOrder: string[] = [];

    for (const { cmd, mount } of items) {
      const disabled = cmd.disabled ? cmd.disabled(mergedCtx) : false;
      const checked = cmd.checked ? cmd.checked(mergedCtx) : undefined;
      const menuItem: ContextMenuItem = {
        type: "item",
        id: cmd.id,
        label: cmd.label,
        shortcut: formatShortcut(cmd.shortcut),
        danger: cmd.danger,
        disabled,
        checked,
        onSelect: () => {
          void executeCommand(cmd.id, mergedCtx);
        },
      };

      if (mount.submenu) {
        let bucket = submenuBuckets.get(mount.submenu);
        if (!bucket) {
          bucket = [];
          submenuBuckets.set(mount.submenu, bucket);
          submenuOrder.push(mount.submenu);
        }
        bucket.push(menuItem);
      } else {
        groupEntries.push(menuItem);
      }
    }

    for (const submenuLabel of submenuOrder) {
      const children = submenuBuckets.get(submenuLabel);
      if (!children || children.length === 0) continue;
      groupEntries.push({
        type: "item",
        id: `submenu:${surface}:${group}:${submenuLabel}`,
        label: submenuLabel,
        disabled: children.every((child) => child.disabled),
        submenu: children,
      });
    }

    if (groupEntries.length === 0) continue;
    if (entries.length > 0) {
      entries.push({ type: "separator", id: `sep:${surface}:${group}` });
    }
    entries.push(...groupEntries);
  }

  return entries;
}

function getEffectivePriority(def: CommandDef): number {
  if (typeof def.priority === "number") return def.priority;
  return SCOPE_DEFAULT_PRIORITY[def.scope ?? "global"];
}

export interface GlobalKeybindingDispatcherOptions {
  getContext?: () => CommandContext;
  isDev?: boolean;
  platform?: "mac" | "other";
}

/**
 * 全局单点 keydown 分发器：
 * 1. 统一 IME 组合态守卫；
 * 2. 生产态拦截 WebView 泄漏键（⌘R / F5 刷新、⌘[ / ⌘] 历史前后退）；
 * 3. 按 priority 降序匹配已注册命令，遵循 allowInInput 输入框焦点隔离。
 * @GOV
 * codes:    BR-SYS-DATA-017-EFFECT-SYS-SYS-UI-BRIDGE-122
 * type:     EFFECT
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-017
 * boundary: in=GlobalKeybindingDispatcherOptions | out=KeydownListenerDisposer | effect=dom_event | does_not=own_db_truth | consumer=BR-SYS-DATA-017
 */
export function installGlobalKeybindingDispatcher(
  options: GlobalKeybindingDispatcherOptions = {},
): () => void {
  if (typeof window === "undefined") return () => {};
  const isDev = options.isDev ?? false;

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.defaultPrevented || isImeComposing(event)) return;

    const platform = options.platform ?? (isMacPlatform() ? "mac" : "other");
    const activeElement = typeof document !== "undefined" ? document.activeElement : null;
    const inInput = isEditableElement(activeElement);
    const ctx: CommandContext = {
      activeElement,
      ...(options.getContext ? options.getContext() : {}),
    };

    const candidates = listCommands()
      .filter((cmd) => Boolean(cmd.shortcut) && matchesShortcutEvent(cmd.shortcut as string, event, platform))
      .sort((a, b) => getEffectivePriority(b) - getEffectivePriority(a));

    for (const cmd of candidates) {
      if (inInput && !cmd.allowInInput) continue;
      if (cmd.when && !cmd.when(ctx)) continue;
      if (cmd.disabled && cmd.disabled(ctx)) continue;
      event.preventDefault();
      event.stopPropagation();
      void cmd.run(ctx);
      return;
    }

    // 生产包 WebView 泄漏兜底：阻止 ⌘R / F5 刷新与 ⌘[ / ⌘] 浏览器历史回退
    if (!isDev) {
      const key = event.key.toLowerCase();
      const modPressed = platform === "mac" ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
      const isReload =
        (modPressed && key === "r" && !event.altKey) ||
        (event.key === "F5" && !event.metaKey && !event.ctrlKey && !event.altKey);
      const isHistoryNav = modPressed && !event.shiftKey && !event.altKey && (key === "[" || key === "]");
      if (isReload || isHistoryNav) {
        event.preventDefault();
      }
    }
  };

  window.addEventListener("keydown", onKeyDown);
  return () => {
    window.removeEventListener("keydown", onKeyDown);
  };
}

export interface GlobalContextMenuGuardOptions {
  isDev?: boolean;
  /** 非输入区存在只读文本选区且业务面未接管右键时触发，供壳层弹出单条「复制」轻量菜单。 */
  onReadOnlySelectionContextMenu?: (detail: { x: number; y: number; text: string }) => void;
}

/**
 * 全局右键兜底守卫（P0-3）：
 * 冒泡阶段运行，若业务面未接管（!defaultPrevented），则屏蔽 WKWebView 原生 Reload/Inspect 菜单；
 * 仅对可编辑原生文本输入框（<input>/<textarea>）及开发态 Shift+右键 放行。
 * 若存在非空只读文本选区且调用方提供了 onReadOnlySelectionContextMenu，则透传坐标与选区文本。
 * @GOV
 * codes:    BR-SYS-DATA-017-GUARD-SYS-SYS-UI-BRIDGE-123
 * type:     GUARD
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-017
 * boundary: in=GlobalContextMenuGuardOptions | out=ContextMenuGuardDisposer | does_not=own_db_truth | consumer=BR-SYS-DATA-017
 */
export function installGlobalContextMenuGuard(
  options: GlobalContextMenuGuardOptions = {},
): () => void {
  if (typeof window === "undefined") return () => {};
  const isDev = options.isDev ?? false;

  const onContextMenu = (event: MouseEvent) => {
    if (event.defaultPrevented) return;
    if (isDev && event.shiftKey) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target && !target.closest("[data-no-native-ctx]") && isNativeTextInput(target)) {
      return;
    }
    event.preventDefault();
    if (options.onReadOnlySelectionContextMenu && typeof window.getSelection === "function") {
      const selectedText = window.getSelection()?.toString() ?? "";
      if (selectedText.trim().length > 0) {
        options.onReadOnlySelectionContextMenu({
          x: event.clientX,
          y: event.clientY,
          text: selectedText,
        });
      }
    }
  };

  window.addEventListener("contextmenu", onContextMenu);
  return () => {
    window.removeEventListener("contextmenu", onContextMenu);
  };
}

let nativeMenuSyncTimer: ReturnType<typeof setTimeout> | null = null;
let nativeMenuSyncSeq = 0;
const pendingNativeMenuPatches = new Map<string, NativeMenuItemStatePatch>();

/**
 * @GOV
 * codes:    BR-SYS-DATA-017-API-SYS-SYS-UI-BRIDGE-124
 * type:     API
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-017
 * boundary: in=NativeMenuItemStatePatchList | out=NativeMenuSyncedViaDispatch | does_not=own_db_truth | consumer=BR-SYS-DATA-017
 */
/** 将命令启停/勾选状态同步至 macOS 原生菜单栏（经统一 dispatch 路由 sys.sync_native_menu）。 */
export async function syncNativeMenuStateNow(items: readonly NativeMenuItemStatePatch[]): Promise<void> {
  if (items.length === 0) return;
  nativeMenuSyncSeq += 1;
  try {
    await invoke("dispatch", {
      request: {
        command: "sys.sync_native_menu",
        correlation_id: `native-menu-sync-${nativeMenuSyncSeq}`,
        params: { items },
      },
    });
  } catch {
    // 非 Tauri 环境（纯浏览器/单测）或非 macOS 静默降级
  }
}

/**
 * 合并窗口内多次原生菜单状态补丁（按 id 归并，避免 App 主题同步与 Workbench 启停同步互冲丢失）。
 * @GOV
 * codes:    BR-SYS-DATA-017-EFFECT-SYS-SYS-UI-BRIDGE-125
 * type:     EFFECT
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-DATA-017
 * boundary: in=PatchGetterCallback | out=DebouncedNativeMenuSync | effect=memory | does_not=own_db_truth | consumer=BR-SYS-DATA-017
 */
export function scheduleNativeMenuSync(getItems: () => readonly NativeMenuItemStatePatch[]): void {
  for (const patch of getItems()) {
    const prev = pendingNativeMenuPatches.get(patch.id);
    pendingNativeMenuPatches.set(patch.id, prev ? { ...prev, ...patch } : { ...patch });
  }
  if (nativeMenuSyncTimer) {
    clearTimeout(nativeMenuSyncTimer);
  }
  nativeMenuSyncTimer = setTimeout(() => {
    nativeMenuSyncTimer = null;
    const merged = Array.from(pendingNativeMenuPatches.values());
    pendingNativeMenuPatches.clear();
    void syncNativeMenuStateNow(merged);
  }, 60);
}
