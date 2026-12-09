import { useEffect, useMemo, useState } from "react";
import { findHtmlMatches } from "./htmlSourceSync";

/**
 * @GOV
 * codes:    BR-ED-DATA-010-EFFECT-ED-ED-EDIT-174
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010
 * boundary: in=HtmlSourceAndFindReplaceOptions | out=FindMatchNavigationAndReplaceCallbacks | does_not=mutate_source_directly
 */

export interface HtmlFindReplaceBarProps {
  source: string;
  mode: "find" | "replace";
  onClose: () => void;
  onReveal: (offset: number) => void;
  onReplaceOne: (offset: number, length: number, replacement: string) => void;
  onReplaceAll: (
    query: string,
    replacement: string,
    options: { caseSensitive: boolean; wholeWord: boolean },
  ) => void;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-010-RB-ED-ED-EDIT-352
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010
 * boundary: in=HtmlSourceAndMatches | out=FindReplaceBarSurface | does_not=own_html_source_truth
 */
export function HtmlFindReplaceBar(props: HtmlFindReplaceBarProps) {
  const [query, setQuery] = useState("");
  const [replacement, setReplacement] = useState("");
  const [caseSensitive, setCaseSensitive] = useState(false);
  const [wholeWord, setWholeWord] = useState(false);
  const [index, setIndex] = useState(0);

  const matches = useMemo(
    () => findHtmlMatches(props.source, query, { caseSensitive, wholeWord }),
    [props.source, query, caseSensitive, wholeWord],
  );

  useEffect(() => {
    setIndex((current) => (matches.length === 0 ? 0 : Math.min(current, matches.length - 1)));
  }, [matches.length]);

  const current = matches[index] ?? null;
  const step = (delta: number) => {
    if (matches.length === 0) return;
    const next = (index + delta + matches.length) % matches.length;
    setIndex(next);
    const match = matches[next];
    if (match) props.onReveal(match.offset);
  };

  return (
    <div
      className="ed-html-findbar"
      role="dialog"
      aria-label="HTML 查找替换"
      style={{
        display: "flex",
        alignItems: "center",
        gap: 8,
        padding: "6px 12px",
        borderBottom: "1px solid #e2e8f0",
        background: "#f8fafc",
        fontSize: 12,
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          props.onClose();
        } else if (event.key === "Enter" && event.target === event.currentTarget.querySelector("input")) {
          event.preventDefault();
          step(event.shiftKey ? -1 : 1);
        }
      }}
    >
      <input
        aria-label="查找内容"
        placeholder="查找"
        value={query}
        autoFocus
        onChange={(event) => setQuery(event.target.value)}
        style={{ width: 180, padding: "3px 6px" }}
      />
      {props.mode === "replace" && (
        <input
          aria-label="替换为"
          placeholder="替换为"
          value={replacement}
          onChange={(event) => setReplacement(event.target.value)}
          style={{ width: 180, padding: "3px 6px" }}
        />
      )}
      <button
        type="button"
        aria-label="区分大小写"
        aria-pressed={caseSensitive}
        title="区分大小写"
        onClick={() => setCaseSensitive((value) => !value)}
      >
        Aa
      </button>
      <button
        type="button"
        aria-label="全词匹配"
        aria-pressed={wholeWord}
        title="全词匹配"
        onClick={() => setWholeWord((value) => !value)}
      >
        词
      </button>
      <span role="status" aria-label="查找结果计数">
        {matches.length === 0 ? 0 : index + 1}/{matches.length}
      </span>
      <button type="button" aria-label="上一个" onClick={() => step(-1)}>
        上一个
      </button>
      <button type="button" aria-label="下一个" onClick={() => step(1)}>
        下一个
      </button>
      {props.mode === "replace" && (
        <>
          <button
            type="button"
            aria-label="替换当前"
            disabled={!current}
            onClick={() => {
              if (!current) return;
              props.onReplaceOne(current.offset, current.length, replacement);
            }}
          >
            替换
          </button>
          <button
            type="button"
            aria-label="全部替换"
            disabled={!query}
            onClick={() => props.onReplaceAll(query, replacement, { caseSensitive, wholeWord })}
          >
            全部替换
          </button>
        </>
      )}
      <button type="button" aria-label="关闭查找" onClick={props.onClose}>
        关闭
      </button>
    </div>
  );
}
