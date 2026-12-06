/**
 * @GOV
 * codes:    BR-ED-DATA-003-DATA-ED-ED-EDIT-318
 * type:     DATA
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=TypedBinderEventNameAndDetail | out=DispatchedCustomEventOrUnsubscribeCallback | does_not=mutate_store_or_write_disk
 */
/**
 * 集中强类型前端跨组件事件总线（替代散落的无类型 `window.dispatchEvent(new CustomEvent("binder:..."))`）。
 */

export interface BinderEventMap {
  "binder:notes-updated": undefined;
  "binder:comments-updated": { path?: string };
  "binder:side-panel-tab": { tab: "files" | "pages" | "outline" };
  "binder:doc-saved": { path: string };
  "binder:diff-settled": { diffId?: string };
  "binder:timeline-changed": { path?: string };
  "binder:open-settings": { tab: "account" | "billing" | "models" };
}

export type BinderEventName = keyof BinderEventMap;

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
