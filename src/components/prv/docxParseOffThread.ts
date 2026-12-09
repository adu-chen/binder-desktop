/**
 * Off-thread Web Worker dispatcher for read-only native DOCX preview parsing (Wave 3b).
 * Off-thread DOCX parser wrapper (Apache-2.0 modified derivative, see THIRD-PARTY-NOTICES.txt).
 *
 * Moves ZIP inflation, XML parsing, and block model construction off the UI thread.
 * When `Worker` is unavailable, blocked by CSP, or crashes/OOMs, gracefully falls back
 * to inline `parseDocx(bytes)` without losing the caller's bytes.
 */
import { parseDocx } from "../../docxEngine/parse";

export type ParsedDocxResult = Awaited<ReturnType<typeof parseDocx>>;

export interface ParseWorkerRequest {
  id: number;
  bytes: ArrayBuffer;
}

export type ParseWorkerResponse =
  | { id: number; ok: true; parsed: ParsedDocxResult }
  | { id: number; ok: false; error: string };

export interface DocxParseWorkerLike {
  onmessage: ((e: MessageEvent<ParseWorkerResponse>) => void) | null;
  onerror: ((e: unknown) => void) | null;
  postMessage(message: ParseWorkerRequest, transfer: Transferable[]): void;
  terminate(): void;
}

type WorkerFactory = () => DocxParseWorkerLike | null;

function defaultWorkerFactory(): DocxParseWorkerLike | null {
  if (typeof Worker === "undefined") return null;
  try {
    return new Worker(new URL("./docxParseWorker.ts", import.meta.url), {
      type: "module",
    }) as unknown as DocxParseWorkerLike;
  } catch {
    return null;
  }
}

let workerFactory: WorkerFactory = defaultWorkerFactory;
let worker: DocxParseWorkerLike | null = null;
let nextId = 0;
const pending = new Map<number, (r: ParseWorkerResponse) => void>();

/** Diagnostic counters for verifying off-thread vs inline execution. */
export const parseDocxStats = { worker: 0, inline: 0 };

function resetWorker(): void {
  const waiting = [...pending.entries()];
  pending.clear();
  try {
    worker?.terminate();
  } catch {
    // ignore termination errors on already-dead worker
  }
  worker = null;
  for (const [id, resolve] of waiting) {
    resolve({ id, ok: false, error: "PRV_DOCX_WORKER_CRASHED" });
  }
}

function getWorker(): DocxParseWorkerLike | null {
  if (worker) return worker;
  const created = workerFactory();
  if (!created) return null;
  worker = created;
  worker.onmessage = (e: MessageEvent<ParseWorkerResponse>) => {
    const resolve = pending.get(e.data.id);
    if (!resolve) return;
    pending.delete(e.data.id);
    resolve(e.data);
  };
  worker.onerror = () => {
    resetWorker();
  };
  return worker;
}

/** Test-only hook: inject custom Worker factory and reset cached worker instance. */
export function _setDocxParseWorkerFactoryForTest(factory: WorkerFactory | null): void {
  resetWorker();
  workerFactory = factory ?? defaultWorkerFactory;
}

/**
 * @GOV
 * codes: BR-PRV-DATA-001-RB-PRV-PRV-VIEW-095, BR-PRV-DATA-002-RB-PRV-PRV-VIEW-095
 * type: RB
 * chain: PRV-VIEW
 * rules: BR-PRV-DATA-001, BR-PRV-DATA-002
 * boundary: in=rawDocxArchiveBytes | out=ParsedDocxResult | delegate=parseDocx | does_not=mutate_source_docx_file
 */
export async function parseDocxOffThread(bytes: Uint8Array): Promise<ParsedDocxResult> {
  const w = getWorker();
  if (!w) {
    parseDocxStats.inline += 1;
    return parseDocx(bytes);
  }
  // Transfer a copy so caller's `bytes` stays intact for readPreviewParts & crash fallback.
  const copy = bytes.slice().buffer as ArrayBuffer;
  const id = ++nextId;
  const response = await new Promise<ParseWorkerResponse>((resolve) => {
    pending.set(id, resolve);
    try {
      w.postMessage({ id, bytes: copy }, [copy]);
    } catch {
      pending.delete(id);
      resetWorker();
      resolve({ id, ok: false, error: "PRV_DOCX_WORKER_POST_FAILED" });
    }
  });
  if (response.ok) {
    parseDocxStats.worker += 1;
    return response.parsed;
  }
  const isWorkerTransportFailure =
    response.error === "PRV_DOCX_WORKER_CRASHED" ||
    response.error === "PRV_DOCX_WORKER_POST_FAILED";
  if (!isWorkerTransportFailure) {
    throw new Error(response.error || "PRV_DOCX_PARSE_FAILED");
  }
  // Worker crashed or post failed: retry cleanly inline with the caller's intact `bytes`.
  parseDocxStats.inline += 1;
  return parseDocx(bytes);
}
