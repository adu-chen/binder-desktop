/**
 * S10-1：会话并行保存结构化快照。
 *
 * 只做"并存"：打开 docx 时把结构化投影（块模型）按路径留一份基线 + 指纹，
 * 不改动任何现有路径（会话真值仍是 HTML、保存仍走 HTML）。
 * 后续 S10-2 用它计算块级变更集。
 */
import type { DocProjectionBlock } from "./docService";

export interface StructuredSnapshot {
  schemaVersion: 1;
  blockCount: number;
  /** 块模型的稳定指纹（与 HTML 的 contentHash 并存，用于判断外部改动）。 */
  hash: string;
  blocks: DocProjectionBlock[];
  capturedAt: number;
}

/**
 * 结构化保存开关：**默认开启**；置 "0" 可回退整篇 HTML 保存。
 * 任何异常或未覆盖的结构场景仍会自动回退 HTML（见 saveDocxDocument）。
 */
export const STRUCTURED_SAVE_KEY = "binder.bdocxStructuredSave";

export function isStructuredSaveEnabled(): boolean {
  try {
    return globalThis.localStorage?.getItem(STRUCTURED_SAVE_KEY) !== "0";
  } catch {
    return true;
  }
}

const snapshots = new Map<string, StructuredSnapshot>();

/** FNV-1a 32 位，稳定且够用于"同一份块模型"判定。 */
function hashText(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

function fingerprint(blocks: DocProjectionBlock[]): string {
  return hashText(JSON.stringify(blocks));
}

export function captureStructuredSnapshot(blocks: DocProjectionBlock[]): StructuredSnapshot {
  const snapshot: StructuredSnapshot = {
    schemaVersion: 1,
    blockCount: blocks.length,
    hash: fingerprint(blocks),
    blocks,
    capturedAt: Date.now(),
  };
  return snapshot;
}

export function setStructuredSnapshot(relPath: string, snapshot: StructuredSnapshot): void {
  snapshots.set(relPath, snapshot);
}

export function getStructuredSnapshot(relPath: string): StructuredSnapshot | null {
  return snapshots.get(relPath) ?? null;
}

export function clearStructuredSnapshot(relPath: string): void {
  snapshots.delete(relPath);
}

/** 序列化用于持久化/对照；只存必要字段（capturedAt 也保留，便于排查）。 */
export function serializeStructuredSnapshot(snapshot: StructuredSnapshot): string {
  return JSON.stringify(snapshot);
}

/** 反序列化：结构不合法时返回 null，由调用方回退（不抛错、不阻塞打开）。 */
export function deserializeStructuredSnapshot(raw: string | null | undefined): StructuredSnapshot | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StructuredSnapshot>;
    if (parsed.schemaVersion !== 1 || !Array.isArray(parsed.blocks)) return null;
    return {
      schemaVersion: 1,
      blockCount: parsed.blocks.length,
      hash: typeof parsed.hash === "string" ? parsed.hash : fingerprint(parsed.blocks),
      blocks: parsed.blocks,
      capturedAt: typeof parsed.capturedAt === "number" ? parsed.capturedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

/** 会话快照是否与给定块模型一致（S10-2 判断"是否需要重算"用）。 */
export function structuredSnapshotMatches(
  relPath: string,
  blocks: DocProjectionBlock[],
): boolean {
  const snapshot = snapshots.get(relPath);
  if (!snapshot) return false;
  return snapshot.hash === fingerprint(blocks);
}

export function structuredSnapshotSummary(): Array<{
  relPath: string;
  blockCount: number;
  hash: string;
}> {
  return [...snapshots.entries()].map(([relPath, snapshot]) => ({
    relPath,
    blockCount: snapshot.blockCount,
    hash: snapshot.hash,
  }));
}

try {
  const scope = globalThis as unknown as Record<string, unknown>;
  scope.__bdocxSnapshot = structuredSnapshotSummary;
} catch {
  // 受限宿主忽略。
}

// —— 保存路径观测（S10 默认开启后用于量化回退率）——

export interface StructuredSaveDiagnostic {
  /** 有变更集且尝试结构化保存的次数。 */
  attempts: number;
  /** 结构化保存成功的次数。 */
  succeeded: number;
  /** 回退整篇 HTML 的次数。 */
  fallbacks: number;
  /** 最近一次回退原因（异常信息或"变更集生成失败"）。 */
  lastReason: string | null;
}

const saveDiagnostic: StructuredSaveDiagnostic = {
  attempts: 0,
  succeeded: 0,
  fallbacks: 0,
  lastReason: null,
};

export function recordStructuredSave(ok: boolean, reason?: string): void {
  saveDiagnostic.attempts += 1;
  if (ok) {
    saveDiagnostic.succeeded += 1;
  } else {
    saveDiagnostic.fallbacks += 1;
    saveDiagnostic.lastReason = reason ?? "unknown";
  }
}

/** 变更集未能生成（例如回算抛错）也计入回退，便于统计真实覆盖率。 */
export function recordChangeSetSkipped(reason: string): void {
  saveDiagnostic.fallbacks += 1;
  saveDiagnostic.lastReason = reason;
}

export function structuredSaveSnapshot(): StructuredSaveDiagnostic {
  return { ...saveDiagnostic };
}

try {
  const scope = globalThis as unknown as Record<string, unknown>;
  scope.__bdocxStructuredSave = structuredSaveSnapshot;
} catch {
  // 受限宿主忽略。
}
