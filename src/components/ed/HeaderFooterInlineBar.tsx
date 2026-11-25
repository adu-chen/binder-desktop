import { useEffect, useRef, useState } from "react";

export type HeaderFooterKind = "header" | "footer";

export interface HeaderFooterInlineBarProps {
  kind: HeaderFooterKind;
  pageNumber?: number;
  initialText: string;
  editable: boolean;
  showPageNumber: boolean;
  pageNumberEditable?: boolean;
  onCommit: (next: { text: string; showPageNumber: boolean }) => void;
  onClose: () => void;
}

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
  editable,
  showPageNumber,
  pageNumberEditable = true,
  onCommit,
  onClose,
}: HeaderFooterInlineBarProps) {
  const [text, setText] = useState(initialText);
  const [showNum, setShowNum] = useState(showPageNumber);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setText(initialText);
    setShowNum(showPageNumber);
  }, [kind, initialText, showPageNumber]);

  useEffect(() => {
    if (editable) inputRef.current?.focus();
  }, [editable, kind]);

  const label = kind === "header" ? "页眉" : "页脚";

  const submit = () => {
    if (editable) {
      onCommit({ text, showPageNumber: showNum });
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
