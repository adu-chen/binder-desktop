/**
 * @GOV
 * codes:    BR-SYS-DATA-003-DATA-SYS-IPC-CALL-007
 * type:     DATA
 * chain:    IPC-CALL
 * rules:    BR-SYS-DATA-003
 * boundary: in=TypedBinderEventNameAndDetail | out=DispatchedCustomEventOrUnsubscribeCallback | does_not=mutate_store_or_write_disk
 */
/**
 * SYS 集中强类型前端跨组件事件总线（替代散落的无类型 `window.dispatchEvent(new CustomEvent("binder:..."))`）。
 */

export interface BinderEventMap {
  "binder:notes-updated": undefined;
  "binder:comments-updated": { path?: string };
  "binder:side-panel-tab": { tab: "files" | "pages" | "outline" };
  "binder:doc-saved": { path: string };
  "binder:doc-restored": { path: string };
  "binder:diff-settled": { diffId?: string };
  "binder:timeline-changed": { path?: string };
  "binder:memory-changed": undefined;
  "binder:open-settings": { tab: "account" | "billing" | "models" };
  "binder:select-all": undefined;
  "binder:xlsx-proposals-changed": { path: string };
  "binder:xlsx-jump-ref": { sheetName: string; rangeA1: string };
  "binder:chart-quick-action": Record<string, unknown>;
  "binder:pptx-open-ai-outline": Record<string, unknown>;
}

export type BinderEventName = keyof BinderEventMap;

/**
 * @GOV
 * codes:    BR-SYS-OBS-003-EFFECT-SYS-SYS-ACTION-BUS-014
 * type:     EFFECT
 * chain:    SYS-ACTION-BUS
 * rules:    BR-SYS-OBS-003
 * boundary: in=BinderEventNameAndPayload | out=DispatchedSubscriberSet | effect=memory | does_not=own_subscriber_rollback
 */
export function emitBinderEvent<K extends BinderEventName>(
  name: K,
  ...args: BinderEventMap[K] extends undefined ? [] : [detail: BinderEventMap[K]]
): void {
  if (typeof window === "undefined") return;
  const detail = args[0];
  window.dispatchEvent(
    detail === undefined ? new CustomEvent(name) : new CustomEvent(name, { detail }),
  );
}

/**
 * @GOV
 * codes:    BR-SYS-OBS-003-EFFECT-SYS-SYS-UI-BRIDGE-016
 * type:     EFFECT
 * chain:    SYS-UI-BRIDGE
 * rules:    BR-SYS-OBS-003
 * boundary: in=BinderEventNameAndHandler | out=UnsubscribeCallback | effect=memory | does_not=own_db_truth
 */
export function onBinderEvent<K extends BinderEventName>(
  name: K,
  handler: (detail: BinderEventMap[K]) => void,
): () => void {
  if (typeof window === "undefined") return () => {};
  const listener = (ev: Event) => {
    handler((ev as CustomEvent<BinderEventMap[K]>).detail);
  };
  window.addEventListener(name, listener);
  return () => window.removeEventListener(name, listener);
}
