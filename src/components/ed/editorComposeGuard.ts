/**
 * 输入法组合态保护（macOS WKWebView / Safari 拼音输入）。
 *
 * 1. 组合期间推迟 tiptap `setOptions`：
 *    `useEditor` 的 options 每次渲染都是新对象，tiptap 会在 React 重渲染时调用
 *    `setOptions` → `view.setProps` / `view.updateState(sameState)`。推迟到
 *    `compositionend` 且 `view.composing === false` 后合并补发一次，不设会在组合中途
 *    强行触发的超时上限。
 *
 * 2. 拦截 ProseMirror `readDOMChange` 在组合态中合成的 Enter 键：
 *    macOS WebKit 在按空格选字时会先发 `beforeinput(deleteCompositionText)` 清空预编辑拼音，
 *    紧接着发 `beforeinput(insertFromComposition)` 插入汉字。在部分 docx 段落中，清空拼音后
 *    ProseMirror 的 `readDOMChange` 会误判为跨块空变更，在 `view.composing === true` 时合成
 *    `keyEvent(13, "Enter")`（`isTrusted === false`）派发给 `handleKeyDown`，导致 Tiptap keymap
 *    执行 `splitBlock` 并提前 `return`：原段落里的拼音没被删除，汉字反而被插进了拆出的新段落。
 *    在 `view.composing === true` 时让合成的 `Enter` 返回 `false`，`readDOMChange` 会继续执行
 *    正常的 DOM diff 替换，删掉预编辑拼音并让汉字落入原段落。
 */
import type { Editor } from "@tiptap/core";

type SetOptions = Editor["setOptions"];

const GUARDED_SYMBOL = Symbol.for("binder.editorComposeGuard");
const POLL_MS = 50;

/**
 * @GOV
 * codes:    BR-ED-STATE-001-EFFECT-ED-ED-EDIT-536
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-STATE-001
 * boundary: in=EditorViewAndCompositionState | out=CompositionGuardedOptions | effect=memory | does_not=own_db_truth
 */
export function guardSetOptionsDuringComposition(editor: Editor): void {
  const host = editor as unknown as Record<symbol, boolean>;
  if (host[GUARDED_SYMBOL]) return;
  host[GUARDED_SYMBOL] = true;

  const originalSetOptions: SetOptions = editor.setOptions.bind(editor);
  let pending: Parameters<SetOptions>[0] | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const flush = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    if (!pending) return;
    if (editor.isDestroyed) {
      pending = null;
      return;
    }
    if (editor.view.composing) {
      timer = setTimeout(flush, POLL_MS);
      return;
    }
    const next = pending;
    pending = null;
    originalSetOptions(next);
  };

  editor.setOptions = (options = {}) => {
    if (editor.isDestroyed || !editor.view.composing) {
      pending = null;
      originalSetOptions(options);
      return;
    }
    pending = { ...pending, ...options };
    if (timer === null) timer = setTimeout(flush, POLL_MS);
  };

  const view = editor.view;
  if (view?.dom && typeof view.dom.addEventListener === "function") {
    const onCompositionEnd = () => {
      if (pending) {
        if (timer !== null) clearTimeout(timer);
        timer = setTimeout(flush, 0);
      }
    };
    view.dom.addEventListener("compositionend", onCompositionEnd);
    editor.on?.("destroy", () => {
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      pending = null;
      view.dom.removeEventListener("compositionend", onCompositionEnd);
    });
  }

  if (view && typeof view.someProp === "function") {
    const origSomeProp = view.someProp.bind(view);
    view.someProp = ((propName: string, f?: (prop: unknown) => unknown) => {
      if (propName === "handleKeyDown" && typeof f === "function" && view.composing) {
        return origSomeProp(propName as "handleKeyDown", (handler: unknown) => {
          if (typeof handler !== "function") return f(handler);
          return f((v: typeof view, event: KeyboardEvent) => {
            if (
              v.composing
              && event
              && event.isTrusted === false
              && (event.key === "Enter" || event.keyCode === 13 || event.key === "Backspace" || event.keyCode === 8)
            ) {
              return false;
            }
            return (handler as (v: typeof view, e: KeyboardEvent) => unknown)(v, event);
          });
        });
      }
      return origSomeProp(propName as never, f as never);
    }) as typeof view.someProp;
  }
}
