/**
 * BXlsx 前端镜像状态入口。
 *
 * P2-2（ED-XLSX-REFACTOR-SPLIT-01）：生产路径已不可达的旧前端解析/字节补丁引擎
 * （`parseXlsxWorkbook` / `patchXlsxPackageBytes` 及其 XML 辅助函数）已删除；
 * 所有 `.xlsx` 读取与保存只允许经权威 Rust 会话（`xlsxService` IPC）。
 * 本模块仅保留仍在使用的类型定义与 `v2SessionStore.ts` 镜像状态。
 */
export const XLSX_ENGINE_VERSION = "2.0.0";

export * from "./v2SessionStore";
