import { useEffect, useRef, useState } from "react";
import type { Editor } from "@tiptap/core";
import type { EditorState, Transaction } from "@tiptap/pm/state";
import {
  beginForeignPaste,
  capturePasteRestore,
  changedRangeOfTransaction,
  defaultPasteMode,
  forceNextPasteMode,
  revertPaste,
  setDefaultPasteMode,
  takePastePayload,
  type PasteMode,
  type PastePayload,
  type PasteRestore,
} from "./pasteOptions";

interface ChipState {
  payload: PastePayload;
  from: number;
  to: number;
  mode: PasteMode;
  restore: PasteRestore;
}

type PastedRange = Pick<ChipState, "from" | "to" | "restore">;

const MODE_OPTIONS: ReadonlyArray<{ mode: PasteMode; label: string }> = [
  { mode: "source", label: "保留源格式" },
  { mode: "merge", label: "合并当前格式" },
  { mode: "text", label: "仅保留纯文本" },
];

const GAP = 6;
const EDGE = 8;
const REVERT_META = "binderPasteOptionsRevert";

/**
 * @GOV
 * codes: BR-ED-DATA-003-EFFECT-ED-ED-EDIT-098
 * type: EFFECT
 * chain: ED-EDIT
 * rules: BR-ED-DATA-003
 * boundary: in=tiptapEditorAndPastePayload | out=floatingPasteOptionsOverlay | does_not=show_native_dialog_or_write_disk
 */
export function PasteOptionsChip({
  editor,
  enabled = true,
}: {
  editor: Editor | null;
  enabled?: boolean;
}) {
  const [chip, setChip] = useState<ChipState | null>(null);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  const [, setPrefTick] = useState(0);
  const reapplying = useRef(false);
  const beforeState = useRef<EditorState | null>(null);
  const reapplied = useRef<PastedRange | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!enabled) {
      setChip(null);
      setOpen(false);
    }
  }, [enabled]);

  useEffect(() => {
    if (!editor || !enabled) return;

    const onBeforeTransaction = ({ transaction }: { transaction: Transaction }) => {
      if (transaction.docChanged) beforeState.current = editor.state;
    };

    const onTransaction = ({
      transaction: tr,
      appendedTransactions,
    }: {
      transaction: Transaction;
      appendedTransactions: Transaction[];
    }) => {
      if (!tr.docChanged) return;
      if (tr.getMeta(REVERT_META)) {
        reapplied.current = null;
        return;
      }
      const payload = reapplying.current ? null : takePastePayload();
      if (!payload && !reapplying.current) {
        setChip(null);
        setOpen(false);
        return;
      }
      const range = changedRangeOfTransaction(tr);
      const restore =
        range && beforeState.current
          ? capturePasteRestore(beforeState.current, [tr, ...appendedTransactions])
          : null;
      const pasted = range && restore ? { from: range.from, to: range.to, restore } : null;
      if (reapplying.current) {
        reapplied.current = pasted;
        return;
      }
      setChip(payload && pasted ? { payload, mode: payload.mode, ...pasted } : null);
      setOpen(false);
    };

    editor.on("beforeTransaction", onBeforeTransaction);
    editor.on("transaction", onTransaction);
    return () => {
      editor.off("beforeTransaction", onBeforeTransaction);
      editor.off("transaction", onTransaction);
    };
  }, [editor, enabled]);

  useEffect(() => {
    if (!editor || !chip) {
      setPos(null);
      return;
    }
    const place = () => {
      try {
        const max = editor.state.doc.content.size;
        const coords = editor.view.coordsAtPos(Math.min(chip.to, max));
        const vw = typeof window !== "undefined" ? window.innerWidth : 1024;
        const vh = typeof window !== "undefined" ? window.innerHeight : 768;
        const left = Math.min(coords.right + GAP, vw - EDGE - 44);
        const top = Math.min(coords.bottom + GAP, vh - EDGE - 32);
        setPos({ left: Math.max(EDGE, left), top: Math.max(EDGE, top) });
      } catch {
        setChip(null);
      }
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [editor, chip]);

  useEffect(() => {
    if (!editor || !chip) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (open) {
        setOpen(false);
      } else {
        setChip(null);
        editor.commands.focus();
      }
    };
    const onPointerDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("mousedown", onPointerDown);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("mousedown", onPointerDown);
    };
  }, [editor, chip, open]);

  if (!enabled || !editor || !chip || !pos) return null;

  const applyMode = (mode: PasteMode) => {
    if (mode === chip.mode) {
      setOpen(false);
      return;
    }
    const view = editor.view;
    const revert = revertPaste(view.state, chip.restore);
    if (!revert) {
      setChip(null);
      setOpen(false);
      return;
    }
    reapplying.current = true;
    try {
      view.dispatch(revert.setMeta(REVERT_META, true));
      forceNextPasteMode(mode);
      beginForeignPaste(chip.payload.html);
      if (mode === "text") {
        view.pasteText(chip.payload.text);
      } else {
        let pasteEvent: ClipboardEvent | undefined;
        try {
          if (typeof DataTransfer !== "undefined" && typeof ClipboardEvent !== "undefined") {
            const dt = new DataTransfer();
            dt.setData("text/html", chip.payload.html);
            if (chip.payload.text) dt.setData("text/plain", chip.payload.text);
            pasteEvent = new ClipboardEvent("paste", { clipboardData: dt });
          }
        } catch {
          pasteEvent = undefined;
        }
        view.pasteHTML(chip.payload.html, pasteEvent);
      }
    } finally {
      reapplying.current = false;
    }
    const pasted = reapplied.current;
    setChip((prev) => (prev && pasted ? { ...prev, ...pasted, mode } : null));
    setOpen(false);
    editor.commands.focus();
  };

  const remembered = defaultPasteMode() === chip.mode;

  return (
    <div
      ref={rootRef}
      className="ed-paste-chip"
      style={{ left: pos.left, top: pos.top }}
      data-testid="paste-options-chip"
    >
      <button
        type="button"
        className="ed-paste-chip-btn"
        title="粘贴选项"
        aria-label="粘贴选项"
        aria-expanded={open}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="ed-paste-chip-label">粘贴</span>
        <span className="ed-paste-chip-caret" aria-hidden="true">▾</span>
      </button>
      {open && (
        <div className="ed-paste-chip-menu" role="menu" aria-label="粘贴格式选项">
          {MODE_OPTIONS.map(({ mode, label }) => (
            <button
              key={mode}
              type="button"
              role="menuitemradio"
              aria-checked={chip.mode === mode}
              className={`ed-paste-chip-item${chip.mode === mode ? " active" : ""}`}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => applyMode(mode)}
            >
              <span className="ed-paste-chip-check" aria-hidden="true">
                {chip.mode === mode ? "✓" : ""}
              </span>
              <span>{label}</span>
            </button>
          ))}
          <div className="ed-paste-chip-sep" />
          <label className="ed-paste-chip-default">
            <input
              type="checkbox"
              checked={remembered}
              onChange={(event) => {
                setDefaultPasteMode(event.target.checked ? chip.mode : "source");
                setPrefTick((tick) => tick + 1);
              }}
            />
            <span>设为默认粘贴方式</span>
          </label>
        </div>
      )}
    </div>
  );
}
