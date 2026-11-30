import { useState } from "react";
import { formatPageNumber } from "../../documentLayout/semantics";

export type NoteNumberFormat =
  | "decimal"
  | "circled"
  | "lowerRoman"
  | "upperRoman"
  | "lowerLetter"
  | "upperLetter";

export type FootnotePosition = "pageBottom" | "beneathText";
export type NoteSpacingPreset = "compact" | "normal" | "relaxed";
export type NoteConvertAction = "footnotesToEndnotes" | "endnotesToFootnotes" | "swapAll";

export interface NoteSettings {
  footnotePosition: FootnotePosition;
  footnoteFormat: NoteNumberFormat;
  endnoteFormat: NoteNumberFormat;
  footnoteStartAt: number;
  endnoteStartAt: number;
  showFootnoteSeparator: boolean;
  showEndnoteSeparator: boolean;
  spacingPreset: NoteSpacingPreset;
}

export const DEFAULT_NOTE_SETTINGS: NoteSettings = {
  footnotePosition: "pageBottom",
  footnoteFormat: "decimal",
  endnoteFormat: "lowerRoman",
  footnoteStartAt: 1,
  endnoteStartAt: 1,
  showFootnoteSeparator: true,
  showEndnoteSeparator: true,
  spacingPreset: "normal",
};

export const NOTE_NUMBER_FORMAT_OPTIONS: Array<{ value: NoteNumberFormat; label: string }> = [
  { value: "decimal", label: "1, 2, 3, …" },
  { value: "circled", label: "①, ②, ③, …" },
  { value: "lowerRoman", label: "i, ii, iii, …" },
  { value: "upperRoman", label: "I, II, III, …" },
  { value: "lowerLetter", label: "a, b, c, …" },
  { value: "upperLetter", label: "A, B, C, …" },
];

const CIRCLED_NUMS = [
  "①", "②", "③", "④", "⑤", "⑥", "⑦", "⑧", "⑨", "⑩",
  "⑪", "⑫", "⑬", "⑭", "⑮", "⑯", "⑰", "⑱", "⑲", "⑳",
];

export function formatNoteOrdinal(
  index1Based: number,
  fmt: NoteNumberFormat,
  startAt = 1,
): string {
  const n = Math.max(1, Math.floor(startAt) + Math.max(1, Math.floor(index1Based)) - 1);
  if (fmt === "decimal") return String(n);
  if (fmt === "circled") return CIRCLED_NUMS[n - 1] ?? `(${n})`;
  return formatPageNumber(n, fmt);
}

export function noteSpacingForPreset(preset: NoteSpacingPreset): { footnote: number; endnote: number } {
  if (preset === "compact") return { footnote: 4, endnote: 10 };
  if (preset === "relaxed") return { footnote: 16, endnote: 26 };
  return { footnote: 8, endnote: 16 };
}

export function FootnoteSettingsDialog({
  settings,
  footnoteCount,
  endnoteCount,
  onApply,
  onConvert,
  onClose,
}: {
  settings: NoteSettings;
  footnoteCount: number;
  endnoteCount: number;
  onApply: (next: NoteSettings) => void;
  onConvert: (action: NoteConvertAction) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<NoteSettings>({ ...settings });
  const [convertNotice, setConvertNotice] = useState<string | null>(null);

  const runConvert = (action: NoteConvertAction, msg: string) => {
    onConvert(action);
    setConvertNotice(msg);
  };

  return (
    <div
      className="ed-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="脚注和尾注设置"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ed-modal-card ed-note-settings-modal">
        <div className="ed-modal-header">
          <span className="ed-modal-title">脚注和尾注</span>
          <button type="button" className="ed-modal-close" aria-label="关闭" onClick={onClose}>
            ×
          </button>
        </div>

        <div className="ed-note-settings-body">
          <section className="ed-note-settings-sec">
            <div className="ed-note-settings-sec-title">位置与分隔线</div>
            <div className="ed-note-settings-grid">
              <label className="ed-note-settings-row">
                <span className="ed-note-settings-label">脚注位置</span>
                <select
                  className="ed-note-settings-select"
                  value={draft.footnotePosition}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      footnotePosition: e.target.value as FootnotePosition,
                    }))
                  }
                >
                  <option value="pageBottom">页面底端</option>
                  <option value="beneathText">文字下方</option>
                </select>
              </label>

              <div className="ed-note-settings-row">
                <span className="ed-note-settings-label">尾注位置</span>
                <span className="ed-note-settings-static">文档结尾（内容末尾）</span>
              </div>

              <label className="ed-note-settings-row">
                <span className="ed-note-settings-label">与正文间距</span>
                <select
                  className="ed-note-settings-select"
                  value={draft.spacingPreset}
                  onChange={(e) =>
                    setDraft((prev) => ({
                      ...prev,
                      spacingPreset: e.target.value as NoteSpacingPreset,
                    }))
                  }
                >
                  <option value="compact">紧凑</option>
                  <option value="normal">标准</option>
                  <option value="relaxed">宽松</option>
                </select>
              </label>
            </div>

            <div className="ed-note-settings-checks">
              <label className="ed-note-settings-check">
                <input
                  type="checkbox"
                  checked={draft.showFootnoteSeparator}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, showFootnoteSeparator: e.target.checked }))
                  }
                />
                <span>显示脚注分隔线</span>
              </label>
              <label className="ed-note-settings-check">
                <input
                  type="checkbox"
                  checked={draft.showEndnoteSeparator}
                  onChange={(e) =>
                    setDraft((prev) => ({ ...prev, showEndnoteSeparator: e.target.checked }))
                  }
                />
                <span>显示尾注分隔线</span>
              </label>
            </div>
          </section>

          <section className="ed-note-settings-sec">
            <div className="ed-note-settings-sec-title">编号格式</div>
            <div className="ed-note-settings-grid">
              <div className="ed-note-settings-row">
                <span className="ed-note-settings-label">脚注编号</span>
                <div className="ed-note-settings-inline">
                  <select
                    className="ed-note-settings-select"
                    aria-label="脚注编号格式"
                    value={draft.footnoteFormat}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        footnoteFormat: e.target.value as NoteNumberFormat,
                      }))
                    }
                  >
                    {NOTE_NUMBER_FORMAT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <label className="ed-note-settings-start">
                    <span>起始</span>
                    <input
                      type="number"
                      min={1}
                      max={999}
                      aria-label="脚注起始编号"
                      value={draft.footnoteStartAt}
                      onChange={(e) => {
                        const v = Number.parseInt(e.target.value, 10);
                        setDraft((prev) => ({
                          ...prev,
                          footnoteStartAt: Number.isFinite(v) && v >= 1 ? v : 1,
                        }));
                      }}
                    />
                  </label>
                </div>
              </div>

              <div className="ed-note-settings-row">
                <span className="ed-note-settings-label">尾注编号</span>
                <div className="ed-note-settings-inline">
                  <select
                    className="ed-note-settings-select"
                    aria-label="尾注编号格式"
                    value={draft.endnoteFormat}
                    onChange={(e) =>
                      setDraft((prev) => ({
                        ...prev,
                        endnoteFormat: e.target.value as NoteNumberFormat,
                      }))
                    }
                  >
                    {NOTE_NUMBER_FORMAT_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                  <label className="ed-note-settings-start">
                    <span>起始</span>
                    <input
                      type="number"
                      min={1}
                      max={999}
                      aria-label="尾注起始编号"
                      value={draft.endnoteStartAt}
                      onChange={(e) => {
                        const v = Number.parseInt(e.target.value, 10);
                        setDraft((prev) => ({
                          ...prev,
                          endnoteStartAt: Number.isFinite(v) && v >= 1 ? v : 1,
                        }));
                      }}
                    />
                  </label>
                </div>
              </div>
            </div>
          </section>

          <section className="ed-note-settings-sec">
            <div className="ed-note-settings-sec-title">
              转换（当前：脚注 {footnoteCount} 条 / 尾注 {endnoteCount} 条）
            </div>
            <div className="ed-note-settings-convert-row">
              <button
                type="button"
                className="ed-note-settings-btn"
                disabled={footnoteCount === 0}
                onClick={() => runConvert("footnotesToEndnotes", "已将全部脚注转换为尾注")}
              >
                脚注全部转为尾注
              </button>
              <button
                type="button"
                className="ed-note-settings-btn"
                disabled={endnoteCount === 0}
                onClick={() => runConvert("endnotesToFootnotes", "已将全部尾注转换为脚注")}
              >
                尾注全部转为脚注
              </button>
              <button
                type="button"
                className="ed-note-settings-btn"
                disabled={footnoteCount === 0 && endnoteCount === 0}
                onClick={() => runConvert("swapAll", "已互换所有脚注与尾注")}
              >
                脚注与尾注互换
              </button>
            </div>
            {convertNotice && <div className="ed-note-settings-notice">{convertNotice}</div>}
          </section>
        </div>

        <div className="ed-modal-footer">
          <button type="button" className="ed-modal-btn" onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="ed-modal-btn is-primary"
            onClick={() => {
              onApply(draft);
              onClose();
            }}
          >
            应用
          </button>
        </div>
      </div>
    </div>
  );
}
