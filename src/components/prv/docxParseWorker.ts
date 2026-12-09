/**
 * ES Module Web Worker entry for read-only native DOCX preview parsing (Wave 3b).
 * Off-thread DOCX parse worker (Apache-2.0 modified derivative, see THIRD-PARTY-NOTICES.txt).
 */
import { parseDocx } from "../../docxEngine/parse";
import type { ParseWorkerRequest, ParseWorkerResponse } from "./docxParseOffThread";

const post = (msg: ParseWorkerResponse, transfer: Transferable[] = []) =>
  (self as unknown as Worker).postMessage(msg, transfer);

self.onmessage = async (e: MessageEvent<ParseWorkerRequest>) => {
  const { id, bytes } = e.data;
  try {
    const parsed = await parseDocx(new Uint8Array(bytes));
    const buffers = new Set<ArrayBuffer>();
    for (const font of parsed.embeddedFonts ?? []) {
      if (font.data?.buffer instanceof ArrayBuffer) {
        buffers.add(font.data.buffer);
      }
    }
    post({ id, ok: true, parsed }, [...buffers]);
  } catch (err) {
    post({ id, ok: false, error: err instanceof Error ? err.message : String(err) });
  }
};
