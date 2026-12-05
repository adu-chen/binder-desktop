/**
 * WEB / M2 · 第三幕交互岛
 *
 * 桌面拖选示范句、移动端点选；弹窗在桌面落页边、在 ≤1024 贴选区下方。
 * 润色/精简/扩写 400ms 后出预览与 Apply；纠错只出“未发现”消息。
 * 所有结果都是本地常量，无网络、无模型。
 */

import {
  APPLIED_STATUS,
  INLINE_GENERATE_MS,
  INLINE_RESULTS,
  INLINE_TARGET,
  type InlineInstruction,
} from "../content/inline-demo";
import {
  canApply,
  createInlineState,
  isPopoverOpen,
  reduceInline,
  type InlineEvent,
  type InlineState,
} from "./inline-state";

interface InlineElements {
  stage: HTMLElement;
  target: HTMLElement;
  popover: HTMLElement;
  quote: HTMLElement;
  body: HTMLElement;
  generating: HTMLElement;
  preview: HTMLElement;
  message: HTMLElement;
  apply: HTMLButtonElement;
  note: HTMLElement;
  close: HTMLButtonElement;
  chips: HTMLButtonElement[];
  status: HTMLElement;
  statusText: HTMLElement;
  reset: HTMLButtonElement;
}

function collect(root: Element): InlineElements | null {
  const pick = <T extends Element>(selector: string): T | null => root.querySelector<T>(selector);
  const stage = pick<HTMLElement>('[data-inline="stage"]');
  const target = pick<HTMLElement>('[data-inline="target"]');
  const popover = pick<HTMLElement>('[data-inline="popover"]');
  const quote = pick<HTMLElement>('[data-inline="quote"]');
  const body = pick<HTMLElement>('[data-inline="body"]');
  const generating = pick<HTMLElement>('[data-inline="generating"]');
  const preview = pick<HTMLElement>('[data-inline="preview"]');
  const message = pick<HTMLElement>('[data-inline="message"]');
  const apply = pick<HTMLButtonElement>('[data-inline="apply"]');
  const note = pick<HTMLElement>('[data-inline="note"]');
  const close = pick<HTMLButtonElement>('[data-inline="close"]');
  const status = pick<HTMLElement>('[data-inline="status"]');
  const statusText = pick<HTMLElement>('[data-inline="status-text"]');
  const reset = pick<HTMLButtonElement>('[data-inline="reset"]');
  const chips = [...root.querySelectorAll<HTMLButtonElement>('[data-inline="chip"]')];
  if (
    !stage || !target || !popover || !quote || !body || !generating || !preview ||
    !message || !apply || !note || !close || !status || !statusText || !reset ||
    chips.length !== 4
  ) {
    return null;
  }
  return {
    stage, target, popover, quote, body, generating, preview, message,
    apply, note, close, chips, status, statusText, reset,
  };
}

function isCoarsePointer(): boolean {
  return window.matchMedia("(pointer: coarse)").matches;
}

export function mountInline(root: HTMLElement): void {
  if (root.dataset.inlineMounted === "true") return;
  const elements = collect(root);
  if (!elements) return;
  root.dataset.inlineMounted = "true";

  let state = createInlineState();
  let timer: number | null = null;

  const clearTimer = (): void => {
    if (timer !== null) window.clearTimeout(timer);
    timer = null;
  };

  const positionPopover = (): void => {
    const below = window.innerWidth <= 1024 || isCoarsePointer();
    elements.popover.dataset.placement = below ? "below" : "margin";
    const rects = [...elements.target.getClientRects()];
    const first = rects[0] ?? elements.target.getBoundingClientRect();
    const last = rects[rects.length - 1] ?? first;
    const stageRect = elements.stage.getBoundingClientRect();
    const top = below
      ? last.bottom - stageRect.top + 8
      : first.top - stageRect.top;
    elements.popover.style.setProperty("--pop-top", `${Math.max(0, Math.round(top))}px`);
  };

  const focusFirstChip = (): void => {
    elements.chips[0]?.focus();
  };

  const render = (focus?: "chips" | "apply" | "close" | "reset" | "target"): void => {
    const open = isPopoverOpen(state);
    elements.popover.hidden = !open;
    elements.stage.classList.toggle("is-popover-open", open);
    elements.target.setAttribute("aria-expanded", String(open));
    elements.target.classList.toggle("is-selected", open);
    elements.quote.textContent = `“${INLINE_TARGET}”`;

    elements.status.hidden = state.phase !== "applied";
    elements.statusText.textContent = state.phase === "applied" ? APPLIED_STATUS : "";

    const bodyVisible = open && state.phase !== "selected";
    elements.body.hidden = !bodyVisible;
    elements.generating.hidden = state.phase !== "generating";
    elements.preview.hidden = state.phase !== "preview";
    elements.preview.textContent = state.phase === "preview" ? state.preview : "";
    elements.message.hidden = state.phase !== "nochange";
    elements.message.textContent = state.phase === "nochange" ? state.message : "";
    elements.apply.hidden = !canApply(state);
    elements.note.hidden = state.phase !== "preview" && state.phase !== "nochange";
    elements.note.textContent = state.phase === "nochange" ? "0 处修改 · 不进 Diff 链路" : "不进 Diff 链路";

    for (const chip of elements.chips) {
      const active = chip.dataset.instruction === state.instruction && state.phase !== "selected";
      chip.classList.toggle("is-active", active);
      chip.setAttribute("aria-pressed", String(active));
    }

    if (open) {
      positionPopover();
      if (elements.popover.dataset.placement === "below") {
        elements.stage.style.setProperty("--pop-space", `${elements.popover.offsetHeight + 16}px`);
      } else {
        elements.stage.style.removeProperty("--pop-space");
      }
    } else {
      elements.stage.style.removeProperty("--pop-space");
    }

    if (focus === "chips") focusFirstChip();
    else if (focus === "apply") elements.apply.focus();
    else if (focus === "close") elements.close.focus();
    else if (focus === "reset") elements.reset.focus();
    else if (focus === "target") elements.target.focus();
  };

  const selectRange = (): void => {
    if (window.innerWidth <= 720 || isCoarsePointer()) return;
    const selection = window.getSelection();
    if (!selection) return;
    const range = document.createRange();
    range.selectNodeContents(elements.target);
    selection.removeAllRanges();
    selection.addRange(range);
  };

  const select = (): void => {
    if (state.phase === "applied") {
      elements.reset.focus();
      return;
    }
    clearTimer();
    selectRange();
    const previous = state;
    const next = reduceInline(state, { type: "select" });
    if (next === state) return;
    state = next;
    render("chips");
    if (previous.phase === "idle") {
      // 打开后再校准一次，覆盖行内元素换行/字体落定的情况。
      requestAnimationFrame(positionPopover);
    }
  };

  const choose = (instruction: InlineInstruction): void => {
    const next = reduceInline(state, { type: "choose", instruction });
    if (next === state) return;
    state = next;
    render();
    clearTimer();
    timer = window.setTimeout(() => {
      timer = null;
      const generated = reduceInline(state, { type: "generated" });
      if (generated === state) return;
      state = generated;
      render(state.phase === "preview" ? "apply" : "close");
    }, INLINE_GENERATE_MS);
  };

  const apply = (): void => {
    if (!canApply(state)) return;
    const replacement = state.preview;
    const next = reduceInline(state, { type: "apply" });
    if (next === state) return;
    elements.target.textContent = replacement;
    state = next;
    clearTimer();
    render("reset");
  };

  const reset = (): void => {
    elements.target.textContent = INLINE_TARGET;
    clearTimer();
    state = reduceInline(state, { type: "reset" });
    render("target");
  };

  const dismiss = (): void => {
    if (!isPopoverOpen(state)) return;
    clearTimer();
    state = reduceInline(state, { type: "dismiss" });
    render("target");
  };

  elements.target.addEventListener("click", (event) => {
    event.preventDefault();
    select();
  });

  elements.target.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" && event.key !== " ") return;
    event.preventDefault();
    select();
  });

  elements.stage.addEventListener("mouseup", (event) => {
    if (elements.popover.contains(event.target as Node)) return;
    if (state.phase === "applied") return;
    const selection = window.getSelection();
    const text = selection?.toString().trim() ?? "";
    if (!text || !INLINE_TARGET.includes(text)) return;
    if (isPopoverOpen(state)) return;
    select();
  });

  for (const chip of elements.chips) {
    chip.addEventListener("click", () => {
      const instruction = chip.dataset.instruction as InlineInstruction | undefined;
      if (instruction && instruction in INLINE_RESULTS) choose(instruction);
    });
  }

  elements.apply.addEventListener("click", apply);
  elements.close.addEventListener("click", dismiss);
  elements.reset.addEventListener("click", reset);

  elements.popover.addEventListener("keydown", (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      dismiss();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key === "Enter" && canApply(state)) {
      event.preventDefault();
      apply();
    }
  });

  document.addEventListener("pointerdown", (event) => {
    if (!isPopoverOpen(state)) return;
    const target = event.target as Node;
    if (elements.popover.contains(target) || elements.target.contains(target)) return;
    dismiss();
  });

  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && isPopoverOpen(state)) {
      event.preventDefault();
      dismiss();
    }
  });

  window.addEventListener("resize", () => {
    if (isPopoverOpen(state)) dismiss();
  });

  // 水合：弹窗保持隐藏；只把静态目标标成可操作，不改变版面。
  render();
}
