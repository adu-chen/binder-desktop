import { useEffect, useMemo, useRef } from "react";
import { Annotation, EditorSelection, EditorState } from "@codemirror/state";
import { EditorView, keymap, lineNumbers, drawSelection, highlightActiveLine } from "@codemirror/view";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import { html as htmlLang } from "@codemirror/lang-html";
import { syntaxHighlighting, defaultHighlightStyle } from "@codemirror/language";
import { searchKeymap } from "@codemirror/search";
import { findElementCoveringOffset } from "./parseMap";
import type { HtmlElementEntry, HtmlParseMap, VaultProjection } from "./types";
import { foldHtmlVault, unfoldHtmlVault } from "./vault";

/**
 * @GOV
 * codes:    BR-ED-DATA-010-EFFECT-ED-ED-EDIT-166
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010
 * boundary: in=HtmlUdeSessionAndSplitEditorCallbacks | out=CodeMirror6SplitPaneWithVaultFoldingAndBidirectionalSidSync | does_not=write_disk_directly
 */

const ExternalSync = Annotation.define<boolean>();

const STRUCTURAL_SKIP = new Set(["html", "head", "meta", "link"]);

export interface HtmlUdeSplitPaneProps {
  source: string;
  parseMap: HtmlParseMap;
  vault: VaultProjection;
  selectedSid: number | null;
  vaultFoldEnabled: boolean;
  onSelectSid: (sid: number | null) => void;
  onToggleVaultFold: (enabled: boolean) => void;
  onSourceChange: (nextFullSource: string) => void;
  /** ED-HTML-2-1：画布选中/Diff 定位后，源码面板滚动并对齐到该节点起止行。 */
  revealOffset?: number | null;
  /** 单调递增的定位请求令牌（同一 offset 重复请求也能重新滚动）。 */
  revealToken?: number;
}

/**
 * @GOV
 * codes:    BR-ED-DATA-010-RB-ED-ED-EDIT-355
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-010
 * boundary: in=SplitPaneProps | out=HtmlUdeSplitPaneSurface | does_not=own_html_source_truth
 */
export function HtmlUdeSplitPane({
  source,
  parseMap,
  vault,
  selectedSid,
  vaultFoldEnabled,
  onSelectSid,
  onToggleVaultFold,
  onSourceChange,
  revealOffset,
  revealToken,
}: HtmlUdeSplitPaneProps) {
  const hostRef = useRef<HTMLDivElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const vaultRef = useRef(vault);
  const foldEnabledRef = useRef(vaultFoldEnabled);
  const parseMapRef = useRef(parseMap);
  const onSourceChangeRef = useRef(onSourceChange);
  const onSelectSidRef = useRef(onSelectSid);
  const lastExternalSidRef = useRef<number | null>(null);

  vaultRef.current = vault;
  foldEnabledRef.current = vaultFoldEnabled;
  parseMapRef.current = parseMap;
  onSourceChangeRef.current = onSourceChange;
  onSelectSidRef.current = onSelectSid;

  const displayedText = vaultFoldEnabled ? vault.foldedSource : source;
  const displayedMap = useMemo(
    () => (vaultFoldEnabled && vault.list.length > 0 ? null : parseMap),
    [vaultFoldEnabled, vault.list.length, parseMap],
  );

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const state = EditorState.create({
      doc: displayedText,
      extensions: [
        lineNumbers(),
        drawSelection(),
        highlightActiveLine(),
        history(),
        htmlLang(),
        syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
        keymap.of([...defaultKeymap, ...historyKeymap, ...searchKeymap]),
        EditorView.lineWrapping,
        EditorView.updateListener.of((update) => {
          if (
            update.docChanged &&
            !update.transactions.some((tr) => tr.annotation(ExternalSync))
          ) {
            const rawEdited = update.state.doc.toString();
            try {
              const full = foldEnabledRef.current
                ? unfoldHtmlVault(rawEdited, vaultRef.current)
                : rawEdited;
              onSourceChangeRef.current(full);
            } catch {
              // 用户正在编辑句柄名称中途尚未闭合时不中断输入，待合法句柄恢复后再同步
            }
          } else if (
            update.selectionSet &&
            !update.transactions.some((tr) => tr.annotation(ExternalSync)) &&
            (!foldEnabledRef.current || vaultRef.current.list.length === 0)
          ) {
            const head = update.state.selection.main.head;
            const hit = findElementCoveringOffset(parseMapRef.current, head);
            if (hit) {
              lastExternalSidRef.current = hit.sid;
              onSelectSidRef.current(hit.sid);
            }
          }
        }),
      ],
    });
    const view = new EditorView({ state, parent: host });
    viewRef.current = view;
    return () => {
      view.destroy();
      viewRef.current = null;
    };
    // 仅在挂载时初始化 CodeMirror 实例；外部文档或折叠切换走增量同步
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 同步外部源码或 Vault 折叠状态变化
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    const currentText = view.state.doc.toString();
    if (currentText === displayedText) return;
    view.dispatch({
      changes: { from: 0, to: currentText.length, insert: displayedText },
      annotations: ExternalSync.of(true),
    });
  }, [displayedText]);

  // ED-HTML-2-1：画布选中 / Diff 定位 → 源码面板精确滚动并选中节点起止区间。
  useEffect(() => {
    if (selectedSid === null) return;
    if (lastExternalSidRef.current === selectedSid) return;
    const entry = parseMap.bySid.get(selectedSid);
    const view = viewRef.current;
    if (!entry || !view) return;
    lastExternalSidRef.current = selectedSid;
    const docText = view.state.doc.toString();
    let from = entry.startTag[0];
    let to = entry.range[1];
    if (foldEnabledRef.current && vault.list.length > 0) {
      const snippet = source.slice(entry.startTag[0], Math.min(entry.startTag[1], entry.startTag[0] + 64));
      const foldedSnippet = foldHtmlVault(snippet).foldedSource;
      const idx = docText.indexOf(foldedSnippet);
      if (idx < 0) return;
      from = idx;
      to = Math.min(docText.length, idx + (entry.range[1] - entry.startTag[0]));
    }
    const maxLen = docText.length;
    const clampedFrom = Math.max(0, Math.min(from, maxLen));
    const clampedTo = Math.max(clampedFrom, Math.min(to, maxLen));
    view.dispatch({
      selection: EditorSelection.range(clampedFrom, clampedTo),
      effects: EditorView.scrollIntoView(clampedFrom, { y: "center" }),
      annotations: ExternalSync.of(true),
    });
  }, [selectedSid, source, parseMap, vault]);

  // ED-HTML-2-1/2-2：查找替换命中或外部定位请求 → 源码面板滚动到指定偏移。
  useEffect(() => {
    if (revealOffset === null || revealOffset === undefined) return;
    const view = viewRef.current;
    if (!view) return;
    const maxLen = view.state.doc.length;
    const at = Math.max(0, Math.min(revealOffset, maxLen));
    const to = Math.min(maxLen, at + 1);
    view.dispatch({
      selection: EditorSelection.range(at, to),
      effects: EditorView.scrollIntoView(at, { y: "center" }),
      annotations: ExternalSync.of(true),
    });
  }, [revealOffset, revealToken]);

  const outlineEntries = useMemo(() => {
    return parseMap.elements
      .filter((e) => !STRUCTURAL_SKIP.has(e.tag))
      .slice(0, 48);
  }, [parseMap]);

  const handleJumpToEntry = (entry: HtmlElementEntry) => {
    onSelectSid(entry.sid);
    const view = viewRef.current;
    if (!view) return;
    // 若开启了 Vault 折叠且存在折叠项，按折叠后文本重新定位相同序号节点区间
    let targetFrom = entry.startTag[0];
    let targetTo = entry.range[1];
    if (displayedMap === null) {
      const snippet = source.slice(entry.startTag[0], Math.min(entry.startTag[1], entry.startTag[0] + 64));
      const foldedSnippet = foldHtmlVault(snippet).foldedSource;
      const idx = view.state.doc.toString().indexOf(foldedSnippet);
      if (idx >= 0) {
        targetFrom = idx;
        targetTo = Math.min(view.state.doc.length, idx + foldedSnippet.length);
      } else {
        return;
      }
    }
    const maxLen = view.state.doc.length;
    const clampedFrom = Math.max(0, Math.min(targetFrom, maxLen));
    const clampedTo = Math.max(clampedFrom, Math.min(targetTo, maxLen));
    view.dispatch({
      selection: EditorSelection.range(clampedFrom, clampedTo),
      effects: EditorView.scrollIntoView(clampedFrom, { y: "center" }),
      annotations: ExternalSync.of(true),
    });
    view.focus();
  };

  const totalSavedKb = useMemo(
    () => (vault.list.reduce((acc, item) => acc + item.byteLength, 0) / 1024).toFixed(1),
    [vault.list],
  );

  return (
    <aside className="ed-html-split-pane" aria-label="HTML 分屏源码与结构定位">
      <div className="ed-html-split-head">
        <div className="ed-html-split-title">
          <span>分屏源码 (CodeMirror 6)</span>
          {vault.list.length > 0 && (
            <span className="ed-html-vault-badge" title="单文件内联 Base64 与大型 JSON 折叠统计">
              Vault: {vault.list.length} 项 ({totalSavedKb} KB)
            </span>
          )}
        </div>
        <label className="ed-html-vault-toggle">
          <input
            type="checkbox"
            checked={vaultFoldEnabled}
            onChange={(e) => onToggleVaultFold(e.target.checked)}
          />
          <span>折叠大数据句柄</span>
        </label>
      </div>

      {outlineEntries.length > 0 && (
        <div className="ed-html-sid-strip" role="navigation" aria-label="HTML 结构锚点导航">
          {outlineEntries.map((entry) => {
            const label =
              entry.tag +
              (entry.idAttr ? `#${entry.idAttr}` : entry.bindTarget ? `@${entry.bindTarget}` : "");
            return (
              <button
                key={entry.sid}
                type="button"
                className={`ed-html-sid-chip${selectedSid === entry.sid ? " is-active" : ""}`}
                onClick={() => handleJumpToEntry(entry)}
                title={`${entry.path} (行 ${entry.line})`}
              >
                <span>{label}</span>
                <code>#{entry.sid}</code>
              </button>
            );
          })}
        </div>
      )}

      <div className="ed-html-cm-host" ref={hostRef} />
    </aside>
  );
}
