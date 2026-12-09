import type { EditFormat, EditSession } from "../store/edStore";

/**
 * 统一编辑会话格式标识（ED-AUDIT-PHASE1B-HOST-DECOUPLE-01）。
 * - 现役 4 格式：`text` | `markdown` | `html`（BDocx）| `html_file`
 * - 预留 2 格式：`bpptx`（BPptx 演示文稿编辑稿）| `bxlsx`（BXlsx 工作簿编辑稿）
 */
export type SessionFormat = EditFormat | "bpptx" | "bxlsx";

/**
 * 2026-11-27 人类决策 2 锁定的统一 Diff Edit 裁决策略：
 * 所有受控可编辑格式（含 BDocx / BPptx / BXlsx / Markdown / HTML / TXT）
 * 一律遵循「Diff 预览即写入 LogicalState 并置脏，显式保存写入 DiskState」。
 */
export type SessionDiffStrategy = "logical_state_preview";

export type SessionSaveOutcome =
  | { ok: true }
  | { ok: false; message: string; conflict?: boolean };

export interface EdSessionAdapter {
  readonly format: SessionFormat;
  /** 统一 Diff Edit 策略（固定为 logical_state_preview）。 */
  readonly diffStrategy: SessionDiffStrategy;
  /** 是否允许在未打开 UI 标签时建立无头 LogicalState。 */
  readonly supportsHeadless: boolean;
  /** 是否由外部独立宿主管理内存会话（如 BPptx / BXlsx，不经过 TipTap / edStore.sessions）。 */
  readonly isExternalHost?: boolean;
  /** 判断工作区相对路径是否可由本适配器接管为无头可编辑会话或外部宿主会话。 */
  matchesHeadlessPath: (relPath: string) => boolean;
  /** 后台按路径保存（不切换活动标签，适用于 edStore.sessions 内的会话）。 */
  saveInBackground: (relPath: string, session: EditSession) => Promise<SessionSaveOutcome>;
  /** 外部宿主后台按路径保存（适用于 isExternalHost=true 的格式，如 BPptx / BXlsx）。 */
  saveExternalInBackground?: (relPath: string) => Promise<SessionSaveOutcome>;
  /** 查询指定路径的外部宿主会话是否处于未保存脏态。 */
  isDirty?: (relPath: string) => boolean;
  /** 列出当前处于未保存脏态的全部外部宿主路径。 */
  listDirtyPaths?: () => string[];
  /** 列出当前已缓存在内存中的全部外部宿主路径（含干净会话，供目录级清理复用）。 */
  listSessionPaths?: () => string[];
  /** 关闭标签或重置时清理该路径对应的外部宿主内存会话。 */
  clearSession?: (relPath: string) => void;
}

const adapters = new Map<SessionFormat, EdSessionAdapter>();
const externalListeners = new Set<() => void>();
const externalSavesInFlight = new Map<string, Promise<SessionSaveOutcome>>();
let externalSessionVersion = 0;

/** 通知订阅方（TabStrip / FileTree / 外部编辑器宿主）外部宿主会话态或脏态已更新。 */
/**
 * @GOV
 * codes:    BR-ED-STATE-003-EFFECT-ED-ED-EDIT-406
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-STATE-003
 * boundary: in=NoInput | out=ExternalChangeNotified | effect=memory | does_not=own_reload_policy
 */
export function notifyExternalSessionChange(): void {
  externalSessionVersion += 1;
  for (const listener of externalListeners) listener();
}

/** 订阅外部宿主会话变化（配合 React `useSyncExternalStore` 使用）。 */
/**
 * @GOV
 * codes:    BR-ED-STATE-003-EFFECT-ED-ED-EDIT-407
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-STATE-003
 * boundary: in=ChangeListener | out=SubscriptionDisposer | effect=memory | does_not=own_reload_policy
 */
export function subscribeExternalSessions(listener: () => void): () => void {
  externalListeners.add(listener);
  return () => {
    externalListeners.delete(listener);
  };
}

/** 返回外部宿主会话单调版本号（供 `useSyncExternalStore` 快照对比）。 */
/**
 * @GOV
 * codes:    BR-ED-STATE-003-QUERY-ED-ED-EDIT-397
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-STATE-003
 * boundary: in=NoInput | out=ExternalSessionVersion | does_not=own_decision
 */
export function getExternalSessionVersion(): number {
  return externalSessionVersion;
}

/** 查询指定外部宿主路径当前是否正处于单飞保存中。 */
/**
 * @GOV
 * codes:    BR-CORE-STATE-001-QUERY-ED-ED-EDIT-398
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001
 * boundary: in=DocumentRelPath | out=SavingBoolean | does_not=own_decision
 */
export function isExternalSessionSaving(relPath: string): boolean {
  return externalSavesInFlight.has(relPath);
}

/**
 * 外部宿主按路径单飞保存入口（UI 宿主 `⌘S`、`saveAllOpenDocuments`、`closeService` 三方共用）。
 * 同路径并发保存复用同一 in-flight Promise，杜绝 `⌘S` 与 `⌘⇧S` 竞态引发的误报冲突。
 */
/**
 * @GOV
 * codes:    BR-CORE-STATE-001-API-ED-ED-EDIT-346
 * type:     API
 * chain:    ED-EDIT
 * rules:    BR-CORE-STATE-001
 * boundary: in=DocumentRelPath | out=SessionSaveOutcome | does_not=bypass_conflict_policy
 */
export function saveExternalSession(relPath: string): Promise<SessionSaveOutcome> {
  const existing = externalSavesInFlight.get(relPath);
  if (existing) return existing;
  const adapter = findExternalAdapterForPath(relPath);
  if (!adapter?.saveExternalInBackground) {
    return Promise.resolve({ ok: false, message: `未注册外部宿主保存适配器: ${relPath}` });
  }
  const task = Promise.resolve()
    .then(() => adapter.saveExternalInBackground!(relPath))
    .catch((error): SessionSaveOutcome => ({
      ok: false,
      message: error instanceof Error ? error.message : String(error),
    }))
    .finally(() => {
      externalSavesInFlight.delete(relPath);
      notifyExternalSessionChange();
    });
  externalSavesInFlight.set(relPath, task);
  notifyExternalSessionChange();
  return task;
}

/** 清理指定路径前缀下的全部外部宿主会话（含干净与脏会话，目录删除/重命名守卫复用）。 */
/**
 * @GOV
 * codes:    BR-ED-STATE-003-EFFECT-ED-ED-EDIT-408
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-STATE-003
 * boundary: in=PathPrefix | out=ClearedSessionSet | effect=memory | does_not=touch_disk
 */
export function clearExternalSessionsUnder(pathPrefix: string): void {
  const prefix = `${pathPrefix}/`;
  const allPaths = new Set<string>(listExternalDirtyPaths());
  for (const adapter of adapters.values()) {
    if (!adapter.isExternalHost || !adapter.listSessionPaths) continue;
    for (const relPath of adapter.listSessionPaths()) {
      allPaths.add(relPath);
    }
  }
  for (const relPath of allPaths) {
    if (relPath === pathPrefix || relPath.startsWith(prefix)) {
      clearExternalSession(relPath);
    }
  }
}

/** 注册或覆盖某格式的会话适配器（供 edService 注册现役格式与 BPptx/BXlsx 外部宿主）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-011-EFFECT-ED-ED-EDIT-409
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=SessionFormatAndAdapter | out=RegisteredAdapterDisposer | effect=memory | does_not=own_session_truth
 */
export function registerSessionAdapter(adapter: EdSessionAdapter): void {
  adapters.set(adapter.format, adapter);
}

/** 按编辑格式查找已注册的会话适配器。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-011-QUERY-ED-ED-EDIT-399
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=SessionFormat | out=EdSessionAdapterOrUndefined | does_not=own_decision
 */
export function getSessionAdapter(format: SessionFormat): EdSessionAdapter | undefined {
  return adapters.get(format);
}

/** 返回全部已注册会话适配器列表。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-011-QUERY-ED-ED-EDIT-400
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=NoInput | out=EdSessionAdapterList | does_not=own_decision
 */
export function listSessionAdapters(): EdSessionAdapter[] {
  return Array.from(adapters.values());
}

/** 查询给定路径是否命中任意支持无头 LogicalState 的已注册适配器。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-011-QUERY-ED-ED-EDIT-401
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=DocumentRelPath | out=HeadlessAdapterOrUndefined | does_not=own_decision
 */
export function findHeadlessAdapterForPath(relPath: string): EdSessionAdapter | undefined {
  if (!relPath) return undefined;
  for (const adapter of adapters.values()) {
    if (adapter.supportsHeadless && adapter.matchesHeadlessPath(relPath)) {
      return adapter;
    }
  }
  return undefined;
}

/** 查询给定路径是否命中外部独立宿主适配器（如 BPptx / BXlsx）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-011-QUERY-ED-ED-EDIT-402
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-011
 * boundary: in=DocumentRelPath | out=ExternalAdapterOrUndefined | does_not=own_decision
 */
export function findExternalAdapterForPath(relPath: string): EdSessionAdapter | undefined {
  if (!relPath) return undefined;
  for (const adapter of adapters.values()) {
    if (adapter.isExternalHost && adapter.matchesHeadlessPath(relPath)) {
      return adapter;
    }
  }
  return undefined;
}

/** 查询给定路径在任意外部宿主适配器中是否处于未保存脏态。 */
/**
 * @GOV
 * codes:    BR-ED-STATE-003-QUERY-ED-ED-EDIT-403
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-STATE-003
 * boundary: in=DocumentRelPath | out=DirtyBoolean | does_not=own_decision
 */
export function isExternalSessionDirty(relPath: string): boolean {
  const adapter = findExternalAdapterForPath(relPath);
  return Boolean(adapter?.isDirty?.(relPath));
}

/** 汇总所有外部宿主适配器当前处于脏态的路径（供 saveAll 与工作区删除/重命名守卫复用）。 */
/**
 * @GOV
 * codes:    BR-ED-STATE-003-QUERY-ED-ED-EDIT-404
 * type:     QUERY
 * chain:    ED-EDIT
 * rules:    BR-ED-STATE-003
 * boundary: in=NoInput | out=DirtyPathList | does_not=own_decision
 */
export function listExternalDirtyPaths(): string[] {
  const out = new Set<string>();
  for (const adapter of adapters.values()) {
    if (!adapter.isExternalHost || !adapter.listDirtyPaths) continue;
    for (const relPath of adapter.listDirtyPaths()) {
      out.add(relPath);
    }
  }
  return Array.from(out);
}

/** 关闭文档标签时通知匹配的外部宿主适配器清理该路径的内存会话。 */
/**
 * @GOV
 * codes:    BR-ED-STATE-003-EFFECT-ED-ED-EDIT-410
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-STATE-003
 * boundary: in=DocumentRelPath | out=ClearedSessionEntry | effect=memory | does_not=touch_disk
 */
export function clearExternalSession(relPath: string): void {
  const adapter = findExternalAdapterForPath(relPath);
  adapter?.clearSession?.(relPath);
}
