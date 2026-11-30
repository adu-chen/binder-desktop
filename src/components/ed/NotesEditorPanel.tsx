import { useEffect, useState, type KeyboardEvent } from "react";
import {
  getDocxV2Session,
  loadDocxZip,
  nextNoteId,
  parseNotesXml,
  peekDocxV2PatchOptions,
  recordDocxV2NoteOverride,
  type NoteInfo,
  type NoteKind,
} from "../../docxEngine/index";
import { NOTE_PART_PATH } from "../../docxEngine/notes";

export interface NotesEditorPanelProps {
  relPath: string;
  initialNotes?: { footnote: NoteInfo[]; endnote: NoteInfo[] };
  focusedNote?: { kind: NoteKind; id?: string | null } | null;
  onInsertAnchor?: (id: string, kind: NoteKind) => void;
  onNotesChange?: (notes: { footnote: NoteInfo[]; endnote: NoteInfo[] }) => void;
  onDirty?: () => void;
  onClose: () => void;
}

function mergePendingOverrides(
  base: NoteInfo[],
  kind: NoteKind,
  relPath: string,
): NoteInfo[] {
  const ov = peekDocxV2PatchOptions(relPath)?.noteOverrides?.[kind];
  if (!ov) return base;
  const map = new Map<string, NoteInfo>(base.map((n) => [n.id, { ...n }]));
  for (const id of ov.deleteIds ?? []) {
    map.delete(id);
  }
  for (const entry of ov.upsert ?? []) {
    const id = entry.id && entry.id.trim() ? entry.id.trim() : nextNoteId(Array.from(map.values()));
    map.set(id, { id, text: entry.text });
  }
  return Array.from(map.values()).sort((a, b) => Number(a.id) - Number(b.id));
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-EFFECT-ED-ED-EDIT-111, BR-ED-DATA-003-EFFECT-ED-ED-EDIT-111
 * type: EFFECT
 * chain: ED-EDIT
 * rules: BR-DOC-DATA-002, BR-ED-DATA-003
 * boundary: in=relPathAndInitialOrArchivedNotes | out=recordedNoteOverridesAndDirtySignal | does_not=write_disk_or_use_native_dialogs
 */
export function NotesEditorPanel({
  relPath,
  initialNotes,
  focusedNote,
  onInsertAnchor,
  onNotesChange,
  onDirty,
  onClose,
}: NotesEditorPanelProps) {
  const [kind, setKind] = useState<NoteKind>(() => focusedNote?.kind ?? "footnote");
  useEffect(() => {
    if (focusedNote?.kind) {
      setKind(focusedNote.kind);
    }
  }, [focusedNote]);
  const [notesByKind, setNotesByKind] = useState<{ footnote: NoteInfo[]; endnote: NoteInfo[] }>(() => ({
    footnote: mergePendingOverrides(initialNotes?.footnote ?? [], "footnote", relPath),
    endnote: mergePendingOverrides(initialNotes?.endnote ?? [], "endnote", relPath),
  }));
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [newText, setNewText] = useState("");

  useEffect(() => {
    if (initialNotes) return;
    let cancelled = false;
    const sess = getDocxV2Session(relPath);
    if (!sess?.baseBytes) {
      setNotesByKind({
        footnote: mergePendingOverrides([], "footnote", relPath),
        endnote: mergePendingOverrides([], "endnote", relPath),
      });
      return;
    }
    void (async () => {
      try {
        const zip = await loadDocxZip(sess.baseBytes);
        const fnFile = zip.file(NOTE_PART_PATH.footnote);
        const enFile = zip.file(NOTE_PART_PATH.endnote);
        const fnBase = fnFile ? parseNotesXml(await fnFile.async("string"), "footnote") : [];
        const enBase = enFile ? parseNotesXml(await enFile.async("string"), "endnote") : [];
        if (cancelled) return;
        setNotesByKind({
          footnote: mergePendingOverrides(fnBase, "footnote", relPath),
          endnote: mergePendingOverrides(enBase, "endnote", relPath),
        });
      } catch {
        // 忽略损坏或非标准包，保留空列表供新增
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [relPath, initialNotes]);

  const currentList = notesByKind[kind];
  const label = kind === "footnote" ? "脚注" : "尾注";

  const handleAdd = () => {
    const trimmed = newText.trim();
    if (!trimmed) return;
    const nextId = nextNoteId(currentList);
    recordDocxV2NoteOverride(relPath, kind, { upsert: [{ id: nextId, text: trimmed }] });
    setNotesByKind((prev) => {
      const next = {
        ...prev,
        [kind]: [...prev[kind], { id: nextId, text: trimmed }],
      };
      onNotesChange?.(next);
      return next;
    });
    onInsertAnchor?.(nextId, kind);
    setNewText("");
    onDirty?.();
  };

  const handleUpdate = (id: string) => {
    const key = `${kind}:${id}`;
    const value = drafts[key];
    if (value === undefined) return;
    recordDocxV2NoteOverride(relPath, kind, { upsert: [{ id, text: value }] });
    setNotesByKind((prev) => {
      const next = {
        ...prev,
        [kind]: prev[kind].map((n) => (n.id === id ? { ...n, text: value } : n)),
      };
      onNotesChange?.(next);
      return next;
    });
    setDrafts((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
    onDirty?.();
  };

  const handleDelete = (id: string) => {
    recordDocxV2NoteOverride(relPath, kind, { deleteIds: [id] });
    setNotesByKind((prev) => {
      const next = {
        ...prev,
        [kind]: prev[kind].filter((n) => n.id !== id),
      };
      onNotesChange?.(next);
      return next;
    });
    onDirty?.();
  };

  const onPanelKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    }
  };

  return (
    <div
      className="ed-notes-panel ed-rb-panel-strip"
      role="region"
      aria-label="脚注与尾注编辑面板"
      data-testid="ed-notes-panel"
      onKeyDown={onPanelKeyDown}
    >
      <div className="ed-rb-group">
        <div className="ed-rb-group-body">
          <div className="ed-notes-tabs" role="tablist" aria-label="注释类型">
            <button
              type="button"
              role="tab"
              aria-selected={kind === "footnote"}
              className={`ed-notes-tab${kind === "footnote" ? " is-active" : ""}`}
              onClick={() => setKind("footnote")}
            >
              脚注 ({notesByKind.footnote.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={kind === "endnote"}
              className={`ed-notes-tab${kind === "endnote" ? " is-active" : ""}`}
              onClick={() => setKind("endnote")}
            >
              尾注 ({notesByKind.endnote.length})
            </button>
          </div>
        </div>
        <div className="ed-rb-group-label">注释类型</div>
      </div>

      <div className="ed-rb-group">
        <div className="ed-rb-group-body">
          <div className="ed-notes-add">
            <input
              type="text"
              className="ed-notes-input"
              aria-label={`新增${label}内容`}
              placeholder={`输入新${label}正文，回车添加…`}
              value={newText}
              onChange={(e) => setNewText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  handleAdd();
                }
              }}
            />
            <button type="button" className="ed-notes-btn is-primary" onClick={handleAdd}>
              添加{label}
            </button>
          </div>
        </div>
        <div className="ed-rb-group-label">新建{label}</div>
      </div>

      <div className="ed-rb-group ed-rb-panel-grow">
        <div className="ed-rb-group-body">
          <div className="ed-notes-list">
            {currentList.length === 0 ? (
              <div className="ed-notes-empty">当前文档暂无{label}，可在左侧添加。</div>
            ) : (
              currentList.map((note) => {
                const draftKey = `${kind}:${note.id}`;
                const val = drafts[draftKey] ?? note.text;
                const changed = drafts[draftKey] !== undefined && drafts[draftKey] !== note.text;
                const isFocused = Boolean(
                  focusedNote &&
                  focusedNote.kind === kind &&
                  focusedNote.id &&
                  String(focusedNote.id) === String(note.id),
                );
                return (
                  <div
                    key={note.id}
                    className={`ed-notes-item${isFocused ? " is-focused" : ""}`}
                    data-testid={`ed-note-item-${note.id}`}
                  >
                    <span className="ed-notes-id">[{note.id}]</span>
                    <input
                      type="text"
                      className="ed-notes-input"
                      aria-label={`${label} ${note.id} 内容`}
                      value={val}
                      onChange={(e) => setDrafts((prev) => ({ ...prev, [draftKey]: e.target.value }))}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && changed) {
                          e.preventDefault();
                          handleUpdate(note.id);
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="ed-notes-btn"
                      disabled={!changed}
                      onClick={() => handleUpdate(note.id)}
                    >
                      更新
                    </button>
                    <button
                      type="button"
                      className="ed-notes-btn is-danger"
                      aria-label={`删除${label} ${note.id}`}
                      onClick={() => handleDelete(note.id)}
                    >
                      删除
                    </button>
                  </div>
                );
              })
            )}
          </div>
        </div>
        <div className="ed-rb-group-label">已有{label}</div>
      </div>

      <div className="ed-rb-group">
        <div className="ed-rb-group-body">
          <button type="button" className="ed-notes-close" onClick={onClose} aria-label="关闭注释面板">
            关闭
          </button>
        </div>
        <div className="ed-rb-group-label">关闭</div>
      </div>
    </div>
  );
}
