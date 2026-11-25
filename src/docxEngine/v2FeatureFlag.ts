const V2_LOADER_STORAGE_KEY = "binder.docx.v2Loader";

/**
 * DOCX 2.0（路线 B）零 HTML 装载灰度开关。
 * Phase 2 期间默认关闭，待 Phase 3 OOXML 外科 Patch 写回闭环完成后切换默认开启。
 */
export function isDocxV2LoaderEnabled(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(V2_LOADER_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function setDocxV2LoaderEnabled(enabled: boolean): void {
  try {
    if (typeof localStorage === "undefined") return;
    if (enabled) localStorage.setItem(V2_LOADER_STORAGE_KEY, "1");
    else localStorage.removeItem(V2_LOADER_STORAGE_KEY);
  } catch {
    // 受限存储环境忽略
  }
}
