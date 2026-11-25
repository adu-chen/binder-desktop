/** @vitest-environment jsdom */
import { readFileSync } from "node:fs";
import { render, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (_cmd: string, args: { request?: { command?: string } }) => {
    const command = args?.request?.command;
    if (command === "de.list_diffs") return { result: [] };
    return { result: {} };
  }),
}));

import { Editor } from "./Editor";
import { edStore } from "../../store/edStore";
import { deStore } from "../../store/deStore";

const REL = "08_DOCX样式能力测试_全样式清单.docx";
const ANCHOR = "new_block_c7cbc237-163d-4b80-85e3-4361d7cc43ef";
const NEW = "new_block_07012074-2c07-4ea5-acbd-4c357fb25086";

it("v5 snapshot + second insert_after pending diff produces green", async () => {
  deStore.reset();
  const html = readFileSync("/tmp/probe-snapshot-v5.html", "utf8");
  const pageSetup = JSON.parse(readFileSync("/tmp/probe-page-setup-v5.json", "utf8"));
  edStore.loadDoc(REL, html, 1, null, "html", "html", { pageSetup });
  deStore.addDiff({
    diffId: "probe-v5",
    blockId: ANCHOR,
    relPath: REL,
    title: "probe",
    before: `${ANCHOR}: `,
    after: `${NEW}: 2000年8月22日`,
    state: "pending",
    patchKind: "block_ops",
    draftMode: "current_editor",
    draftPreviewState: undefined,
    blockOpsPayload: {
      payloadVersion: 1,
      base: { sessionVersion: 4, contentHash: "14f8c962" },
      operations: [{
        op: "insert_after",
        blockId: ANCHOR,
        fingerprint: "",
        expectedNodeType: "paragraph",
        beforeNode: {},
        afterNode: { type: "paragraph", attrs: { blockId: NEW }, content: [{ type: "text", marks: [{ type: "strike" }], text: "2000年8月22日" }] },
      }],
    },
  } as never);
  const { container } = render(<Editor visible />);
  await waitFor(() => {
    expect(deStore.getSnapshot().diffs[0]?.draftApplied).toBe(true);
    const green = container.querySelector(".green-review-pending");
    console.log("V5_GREEN", green?.outerHTML.slice(0, 300));
    expect(green).not.toBeNull();
  });
});
