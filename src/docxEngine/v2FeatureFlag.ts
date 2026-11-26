export const DOCX_ENGINE_VERSION = "2.0.0" as const;

/**
 * DOCX 2.0（路线 B）零 HTML 装载与 OOXML 外科写回已于 Phase D 全面切轨并退役旧 HTML 回退，
 * 恒返回 true；保留导出函数以兼容既有调用方。
 */
export function isDocxV2LoaderEnabled(): boolean {
  return true;
}

export function setDocxV2LoaderEnabled(_enabled: boolean): void {
  // Phase D 已退役 v2Loader="0" 回滚开关，保留空操作导出以维持 API 稳定。
}
