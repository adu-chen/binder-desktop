import { useEffect, useRef, useState } from "react";

export type HeaderFooterKind = "header" | "footer";
export type HeaderFooterInlineAlign = "left" | "center" | "right";

export interface HeaderFooterInlineBarProps {
  kind: HeaderFooterKind;
  pageNumber?: number;
  initialText: string;
  initialAlign?: HeaderFooterInlineAlign;
  editable: boolean;
  showPageNumber: boolean;
  pageNumberEditable?: boolean;
  onCommit: (next: {
    text: string;
    showPageNumber: boolean;
    align?: HeaderFooterInlineAlign;
  }) => void;
  onSwitchKind?: (nextKind: HeaderFooterKind) => void;
  onClose: () => void;
}

const ALIGN_OPTIONS: ReadonlyArray<{ value: HeaderFooterInlineAlign; label: string }> = [
  { value: "left", label: "左对齐" },
  { value: "center", label: "居中" },
  { value: "right", label: "右对齐" },
];

const QUICK_FIELDS: ReadonlyArray<{ token: string; label: string }> = [
  { token: "{PAGE}", label: "+页码" },
  { token: "{NUMPAGES}", label: "+总页数" },
  { token: "{DATE}", label: "+日期" },
];

/**
 * @GOV
 * codes: BR-ED-DATA-003-EFFECT-ED-ED-EDIT-100
 * type: EFFECT
 * chain: ED-EDIT
 * rules: BR-ED-DATA-003
 * boundary: in=headerFooterKindInitialTextAndPageNumberToggle | out=pageSetupPatchCommit | does_not=overwrite_complex_ooxml_headers_or_write_disk
 */
export function HeaderFooterInlineBar({
  kind,
  pageNumber,
  initialText,
  initialAlign = "left",
  editable,
  showPageNumber,
  pageNumberEditable = true,
  onCommit,
  onSwitchKind,
  onClose,
}: HeaderFooterInlineBarProps) {
  const [text, setText] = useState(initialText);
  const [align, setAlign] = useState<HeaderFooterInlineAlign>(initialAlign);
  const [showNum, setShowNum] = useState(showPageNumber);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setText(initialText);
    setAlign(initialAlign);
    setShowNum(showPageNumber);
  }, [kind, initialText, initialAlign, showPageNumber]);

  useEffect(() => {
    if (editable) inputRef.current?.focus();
  }, [editable, kind]);

  const label = kind === "header" ? "页眉" : "页脚";

  const insertFieldToken = (token: string) => {
    setText((prev) => (prev && !prev.endsWith(" ") ? `${prev} ${token}` : `${prev}${token}`));
    inputRef.current?.focus();
  };

  const submit = () => {
    if (editable) {
      const payload: { text: string; showPageNumber: boolean; align?: HeaderFooterInlineAlign } = {
        text,
        showPageNumber: showNum,
      };
      if (align !== "left" || initialAlign !== "left") {
        payload.align = align;
      }
      onCommit(payload);
    } else if (pageNumberEditable && showNum !== showPageNumber) {
      onCommit({ text: initialText, showPageNumber: showNum });
    }
    onClose();
  };

  return (
    <div
      className="ed-hf-inline-bar"
      role="region"
      aria-label={`编辑${label}`}
      data-testid="ed-hf-inline-bar"
    >
      <span className="ed-hf-inline-badge">
        {label}{pageNumber ? ` · 第 ${pageNumber} 页` : ""}
      </span>
      {editable ? (
        <>
          <input
            ref={inputRef}
            type="text"
            className="ed-hf-inline-input"
            aria-label={`${label}内容`}
            placeholder={`输入${label}文本…`}
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                submit();
              } else if (e.key === "Escape") {
                e.preventDefault();
                onClose();
              }
            }}
          />
          <div className="ed-hf-inline-fields" role="group" aria-label={`${label}快捷域与对齐`}>
            {ALIGN_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                className={`ed-hf-chip${align === opt.value ? " is-active" : ""}`}
                aria-label={`${label}${opt.label}`}
                aria-pressed={align === opt.value}
                onClick={() => setAlign(opt.value)}
              >
                {opt.label.slice(0, 1)}
              </button>
            ))}
            {QUICK_FIELDS.map((f) => (
              <button
                key={f.token}
                type="button"
                className="ed-hf-chip"
                onClick={() => insertFieldToken(f.token)}
              >
                {f.label}
              </button>
            ))}
          </div>
        </>
      ) : (
        <span className="ed-hf-inline-readonly" role="status">
          当前{label}包含复杂排版结构，已受保护不可简写覆盖
        </span>
      )}
      {pageNumberEditable && (
        <label className="ed-hf-inline-toggle">
          <input
            type="checkbox"
            checked={showNum}
            onChange={(e) => setShowNum(e.target.checked)}
          />
          <span>显示页码</span>
        </label>
      )}
      <div className="ed-hf-inline-actions">
        {onSwitchKind && (
          <button
            type="button"
            className="ed-hf-chip"
            title={kind === "header" ? "切换到页脚编辑" : "切换到页眉编辑"}
            onClick={() => onSwitchKind(kind === "header" ? "footer" : "header")}
          >
            {kind === "header" ? "切到页脚" : "切到页眉"}
          </button>
        )}
        <button type="button" className="ed-hf-inline-save" onClick={submit}>
          完成
        </button>
        <button type="button" onClick={onClose}>
          取消
        </button>
      </div>
    </div>
  );
}
