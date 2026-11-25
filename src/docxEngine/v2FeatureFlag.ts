const V2_LOADER_STORAGE_KEY = "binder.docx.v2Loader";

export const DOCX_ENGINE_VERSION = "2.0.0" as const;

/**
 * DOCX 2.0（路线 B）零 HTML 装载与 OOXML 外科写回开关。
 * Phase 5 起默认开启；仅当显式写入 "0" 时安全回退至 legacy 路径。
 */
export function isDocxV2LoaderEnabled(): boolean {
  try {
    if (typeof localStorage === "undefined") return true;
    return localStorage.getItem(V2_LOADER_STORAGE_KEY) !== "0";
  } catch {
    return true;
  }
}

export function setDocxV2LoaderEnabled(enabled: boolean): void {
  try {
    if (typeof localStorage === "undefined") return;
    if (enabled) localStorage.setItem(V2_LOADER_STORAGE_KEY, "1");
    else localStorage.setItem(V2_LOADER_STORAGE_KEY, "0");
  } catch {
    // 受限存储环境忽略
  }
}
