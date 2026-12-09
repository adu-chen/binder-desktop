import { resolveEditorHostKind } from "../components/ed/editorHostRegistry";
import { edStore } from "../store/edStore";
import type { DiffView } from "../store/deStore";
import type { DiffHostAdapter, DiffHostKind } from "./types";

/**
 * @GOV
 * codes:    BR-DE-DATA-001-API-DE-DE-DIFF-021, BR-DE-STATE-001-API-DE-DE-DIFF-021
 * type:     API
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-001, BR-DE-STATE-001
 * term_ref: TERM-DE-001, TERM-DE-003
 * boundary: in=DiffHostAdapterRegistrationAndReadySignals | out=RoutedHostAdapterAndEventDrivenReadyWaiter | does_not=mutate_document_or_mount_dom
 */

const adapters = new Map<DiffHostKind, DiffHostAdapter>();
const readyListeners = new Map<DiffHostKind, Set<(relPath: string) => void>>();

/** 注册指定宿主类型的 DiffHostAdapter。 */
/**
 * @GOV
 * codes:    BR-DE-DATA-005-EFFECT-DE-DE-DIFF-306
 * type:     EFFECT
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-005
 * boundary: in=DiffHostAdapter | out=RegisteredAdapterDisposer | effect=memory | does_not=hold_document_truth
 */
export function registerDiffHostAdapter(adapter: DiffHostAdapter): () => void {
  adapters.set(adapter.hostKind, adapter);
  return () => {
    if (adapters.get(adapter.hostKind) === adapter) {
      adapters.delete(adapter.hostKind);
    }
  };
}

/** 注销指定宿主类型的 DiffHostAdapter（传入 adapter 时仅在匹配当前注册项时注销，防竞态误删）。 */
/**
 * @GOV
 * codes:    BR-DE-DATA-005-EFFECT-DE-DE-DIFF-307
 * type:     EFFECT
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-005
 * boundary: in=HostKindAndAdapter | out=AdapterRemovedResult | effect=memory | does_not=hold_document_truth
 */
export function unregisterDiffHostAdapter(hostKind: DiffHostKind, adapter?: DiffHostAdapter): void {
  if (!adapter || adapters.get(hostKind) === adapter) {
    adapters.delete(hostKind);
  }
}

/** 查询已注册的宿主适配器。 */
/**
 * @GOV
 * codes:    BR-DE-DATA-005-QUERY-DE-DE-DIFF-005
 * type:     QUERY
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-005
 * boundary: in=DiffHostKind | out=DiffHostAdapterOrNull | does_not=own_decision
 */
export function getDiffHostAdapter(hostKind: DiffHostKind): DiffHostAdapter | null {
  return adapters.get(hostKind) ?? null;
}

/** 宿主组件完成某文档挂载/初始化后广播就绪信号。 */
/**
 * @GOV
 * codes:    BR-DE-DATA-005-EFFECT-DE-DE-DIFF-309
 * type:     EFFECT
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-005
 * boundary: in=DiffIdAndHostKind | out=HostReadyNotified | effect=memory | does_not=own_db_truth
 */
export function notifyDiffHostReady(hostKind: DiffHostKind, relPath: string): void {
  const clean = relPath.trim();
  if (!clean) return;
  const set = readyListeners.get(hostKind);
  if (!set) return;
  for (const fn of Array.from(set)) {
    try {
      fn(clean);
    } catch (err) {
      console.error("[diffCore] host ready listener error", hostKind, clean, err);
    }
  }
}

/** 订阅某宿主的全局就绪广播。 */
/**
 * @GOV
 * codes:    BR-DE-DATA-005-EFFECT-DE-DE-DIFF-310
 * type:     EFFECT
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-005
 * boundary: in=DiffIdAndListener | out=UnsubscribeCallback | effect=memory | does_not=own_db_truth
 */
export function subscribeDiffHostReady(
  hostKind: DiffHostKind,
  listener: (relPath: string) => void,
): () => void {
  let set = readyListeners.get(hostKind);
  if (!set) {
    set = new Set();
    readyListeners.set(hostKind, set);
  }
  set.add(listener);
  return () => {
    set?.delete(listener);
  };
}

/** 按 DiffView 元数据与当前会话格式解析其归属的 DiffHostKind。 */
/**
 * @GOV
 * codes:    BR-DE-DATA-005-QUERY-DE-DE-DIFF-006
 * type:     QUERY
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-005
 * boundary: in=DiffCard | out=DiffHostKind | does_not=own_db_truth
 */
export function resolveDiffHostKindForDiff(diff: Pick<DiffView, "hostKind" | "relPath" | "anchor">): DiffHostKind {
  if (diff.hostKind) return diff.hostKind;
  if (diff.anchor?.kind === "html_dom") return "html_canvas";
  if (diff.anchor?.kind === "text_line") return "plain_text";
  if (diff.anchor?.kind === "sheet_range") return "sheet";
  if (diff.anchor?.kind === "pptx_shape") return "pptx";

  const relPath = diff.relPath?.trim() ?? "";
  const sess = relPath ? edStore.getSnapshot().sessions[relPath] : undefined;
  const resolved = resolveEditorHostKind("doc", sess?.editFormat, relPath || null);
  return resolved === "preview" ? "rich_doc" : resolved;
}

/**
 * 事件驱动等待目标宿主就绪（替代固定 600ms 盲轮询）。
 * 同时支持自定义额外谓词（例如等待 `draftPreviewState !== "queued"`），默认超时 3000ms。
 */
/**
 * @GOV
 * codes:    BR-DE-DATA-005-API-DE-DE-DIFF-306
 * type:     API
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-005
 * boundary: in=DiffIdAndTimeout | out=HostReadyResult | does_not=own_db_truth
 */
export function waitForDiffHostReady(
  hostKind: DiffHostKind,
  relPath: string,
  options?: { timeoutMs?: number; extraReadyCheck?: () => boolean },
): Promise<boolean> {
  const timeoutMs = options?.timeoutMs ?? 3000;
  const checkReady = () => {
    const adapter = adapters.get(hostKind);
    if (!adapter || !adapter.isReady(relPath)) return false;
    return options?.extraReadyCheck ? options.extraReadyCheck() : true;
  };

  if (checkReady()) return Promise.resolve(true);

  return new Promise<boolean>((resolve) => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let poll: ReturnType<typeof setInterval> | null = null;
    const unsubs: Array<() => void> = [];

    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      if (poll !== null) clearInterval(poll);
      for (const unsub of unsubs) unsub();
      resolve(ok);
    };

    const onSignal = (readyPath: string) => {
      if (readyPath === relPath && checkReady()) {
        finish(true);
      }
    };

    const adapter = adapters.get(hostKind);
    if (adapter) {
      unsubs.push(adapter.onReady(onSignal));
    }
    unsubs.push(subscribeDiffHostReady(hostKind, onSignal));

    // 兜底低频检查：覆盖 extraReadyCheck（如 previewQueued -> applied）或适配器延迟注册场景
    poll = setInterval(() => {
      if (checkReady()) finish(true);
    }, 60);

    timer = setTimeout(() => {
      finish(checkReady());
    }, timeoutMs);
  });
}

/** 测试辅助：清空全部注册适配器与监听器。 */
/**
 * @GOV
 * codes:    BR-DE-DATA-005-EFFECT-DE-DE-DIFF-311
 * type:     EFFECT
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-005
 * boundary: in=NoInput | out=HostRegistryReset | effect=memory | does_not=own_db_truth
 */
export function resetDiffHostRegistryForTest(): void {
  adapters.clear();
  readyListeners.clear();
}
