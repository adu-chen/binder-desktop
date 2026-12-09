// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { emitBinderEvent, onBinderEvent } from "./binderEvents";

// covers: BR-SYS-OBS-003
describe("binderEvents 前端事件总线", () => {
  it("带载荷事件派发给订阅者，取消订阅后不再收到", () => {
    const seen: unknown[] = [];
    const off = onBinderEvent("binder:doc-saved", (detail) => seen.push(detail));
    emitBinderEvent("binder:doc-saved", { path: "a.docx" });
    off();
    emitBinderEvent("binder:doc-saved", { path: "b.docx" });
    expect(seen).toEqual([{ path: "a.docx" }]);
  });

  it("无载荷事件以 null 派发", () => {
    const seen: unknown[] = [];
    const off = onBinderEvent("binder:notes-updated", (detail) => seen.push(detail));
    emitBinderEvent("binder:notes-updated");
    off();
    expect(seen).toEqual([null]);
  });
});
