/**
 * WEB / M2 · 第二幕交互岛
 *
 * 只增强 [data-island="ledger"]：正常路径、冲突路径、实时收据、
 * 8 态标本高亮。静态初始 pending 可读；JS 不在首屏重排。
 */

import {
  LEDGER_APPLY_MS,
  createLedgerState,
  ledgerVisualState,
  reduceLedger,
  type LedgerEvent,
  type LedgerPhase,
  type LedgerState,
} from "./ledger-state";

interface LedgerElements {
  controls: HTMLElement;
  rail: HTMLElement;
  receipt: HTMLElement;
  live: HTMLElement;
  steps: Map<string, HTMLElement>;
  stateItems: HTMLElement[];
}

function collect(root: Element): LedgerElements | null {
  const controls = root.querySelector<HTMLElement>('[data-ledger="controls"]');
  const rail = root.querySelector<HTMLElement>('[data-ledger="rail"]');
  const receipt = root.querySelector<HTMLElement>('[data-ledger="receipt"]');
  const live = root.querySelector<HTMLElement>('[data-ledger="live"]');
  if (!controls || !rail || !receipt || !live) return null;
  const steps = new Map<string, HTMLElement>();
  for (const step of rail.querySelectorAll<HTMLElement>("[data-rail]")) {
    const key = step.dataset.rail;
    if (key) steps.set(key, step);
  }
  if (steps.size < 4) return null;
  return {
    controls,
    rail,
    receipt,
    live,
    steps,
    stateItems: [...root.querySelectorAll<HTMLElement>(".state-item[data-state]")],
  };
}

function makeButton(label: string, action: string, className: string): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.dataset.ledgerAction = action;
  button.textContent = label;
  return button;
}

function receiptRow(
  time: string,
  state: string,
  note: string,
  tone: "pending" | "applying" | "accepted" | "saved" | "conflict" | "placeholder",
): HTMLElement {
  const row = document.createElement("div");
  row.className = `receipt-row receipt-${tone}`;
  const timeSpan = document.createElement("span");
  timeSpan.className = "receipt-time";
  timeSpan.textContent = `${time} `;
  const stateSpan = document.createElement("span");
  stateSpan.className = "receipt-state";
  stateSpan.textContent = `${state} `;
  const noteSpan = document.createElement("span");
  noteSpan.className = "receipt-note";
  noteSpan.textContent = note;
  row.append(timeSpan, stateSpan, noteSpan);
  return row;
}

export function mountLedger(root: HTMLElement): void {
  if (root.dataset.ledgerMounted === "true") return;
  const elements = collect(root);
  if (!elements) return;
  root.dataset.ledgerMounted = "true";

  let state = createLedgerState();
  let timer: number | null = null;

  const focusAction = (action: string): boolean => {
    const button = elements.controls.querySelector<HTMLButtonElement>(`[data-ledger-action="${action}"]`);
    if (!button || button.disabled) return false;
    button.focus();
    return true;
  };

  const renderControls = (previous?: LedgerState): void => {
    elements.controls.replaceChildren();
    if (state.phase === "pending") {
      elements.controls.append(
        makeButton("接受", "accept", "ledger-btn ledger-btn-accept"),
        makeButton("制造一次冲突", "conflict", "ledger-btn ledger-btn-ghost"),
      );
    } else if (state.phase === "applying") {
      const label = document.createElement("span");
      label.className = "ledger-applying";
      label.textContent = "写入中…";
      const bar = document.createElement("span");
      bar.className = "ledger-progress";
      bar.setAttribute("aria-hidden", "true");
      bar.append(document.createElement("span"));
      elements.controls.append(label, bar);
    } else if (state.phase === "accepted") {
      elements.controls.append(
        makeButton("保存", "save", "ledger-btn ledger-btn-save"),
        makeButton("重放", "reset", "ledger-btn ledger-btn-ghost"),
      );
    } else if (state.phase === "saved") {
      elements.controls.append(makeButton("重放", "reset", "ledger-btn ledger-btn-ghost"));
    } else {
      const disabled = makeButton("接受", "accept", "ledger-btn ledger-btn-accept");
      disabled.disabled = true;
      elements.controls.append(
        disabled,
        makeButton("重新生成", "reset", "ledger-btn ledger-btn-ghost"),
      );
    }

    if (!previous) return;
    if (state.phase === "accepted" && previous.phase === "applying") {
      focusAction("save");
    } else if (state.phase === "saved") {
      focusAction("reset");
    } else if (state.phase === "conflict") {
      focusAction("reset");
    } else if (state.phase === "pending" && previous.phase !== "pending") {
      focusAction("accept");
    }
  };

  const renderRail = (): void => {
    const phases: Record<string, string> = {
      pending: "is-future",
      accepted: "is-future",
      saved: "is-future",
      timeline: "is-future",
    };
    phases.pending = state.phase === "pending" ? "is-active" : "is-passed";
    if (state.phase === "applying") phases.accepted = "is-applying";
    else if (state.phase === "accepted" || state.phase === "saved") phases.accepted = "is-done";
    else if (state.phase === "conflict") phases.accepted = "is-conflict";
    if (state.phase === "saved") {
      phases.saved = "is-done";
      phases.timeline = "is-done";
    }

    const classes = ["is-active", "is-passed", "is-applying", "is-done", "is-conflict", "is-future"];
    for (const [key, step] of elements.steps) {
      step.classList.remove(...classes);
      step.classList.add(phases[key] ?? "is-future");
      step.removeAttribute("aria-current");
    }
    const currentKey = state.phase === "saved" ? "saved" : "accepted";
    const current = elements.steps.get(state.phase === "pending" ? "pending" : currentKey);
    current?.setAttribute("aria-current", "step");

    const acceptedStep = elements.steps.get("accepted");
    const code = acceptedStep?.querySelector<HTMLElement>(".rail-code");
    const name = acceptedStep?.querySelector<HTMLElement>(".rail-name");
    if (!code || !name) return;
    if (state.phase === "applying") {
      code.textContent = "APPLYING";
      name.textContent = "写入中";
    } else if (state.phase === "conflict") {
      code.textContent = "CONFLICT";
      name.textContent = "冲突";
    } else {
      code.textContent = "ACCEPTED";
      name.textContent = state.phase === "saved" ? "已接受" : "已接受 · 未写入";
    }
    const pendingStep = elements.steps.get("pending");
    pendingStep?.classList.toggle("is-active", state.phase === "pending");
  };

  const renderStateList = (): void => {
    const current = ledgerVisualState(state);
    const acceptedNote = elements.stateItems
      .find((item) => item.dataset.state === "accepted")
      ?.querySelector<HTMLElement>(".state-note");
    if (acceptedNote) acceptedNote.textContent = state.phase === "saved" ? "已写入" : "未写入";
    for (const item of elements.stateItems) {
      const active = item.dataset.state === current;
      item.classList.toggle("is-current", active);
      if (active) item.setAttribute("aria-current", "step");
      else item.removeAttribute("aria-current");
    }
  };

  const renderReceipt = (): void => {
    elements.receipt.replaceChildren();
    const pending = () => receiptRow("+000ms", "PENDING", "#128 · 段落 2 · 待确认", "pending");

    if (state.phase === "pending") {
      elements.receipt.append(
        pending(),
        receiptRow("—", "WAIT", "点击接受或制造冲突", "placeholder"),
      );
    } else if (state.phase === "applying") {
      elements.receipt.append(
        pending(),
        receiptRow("+000ms", "APPLYING", "#128 · 校验锚点与基线", "applying"),
      );
    } else if (state.phase === "accepted") {
      elements.receipt.append(
        pending(),
        receiptRow("+000ms", "APPLYING", "#128 · 校验锚点与基线", "applying"),
        receiptRow("+240ms", "ACCEPTED", "#128 · 未写入 · 磁盘上仍是旧内容", "accepted"),
      );
    } else if (state.phase === "saved") {
      elements.receipt.append(
        pending(),
        receiptRow("+000ms", "APPLYING", "#128 · 校验锚点与基线", "applying"),
        receiptRow("+240ms", "ACCEPTED", "#128 · 未写入 · 磁盘上仍是旧内容", "accepted"),
        receiptRow("—", "SAVED", "#128 · 已写入 · 时间轴 +1", "saved"),
      );
    } else {
      elements.receipt.append(
        pending(),
        receiptRow("+000ms", "CONFLICT", "#128 · 目标块已在提案后变化 · 接受已禁用", "conflict"),
      );
    }
  };

  const renderLive = (): void => {
    const messages: Record<LedgerPhase, string> = {
      pending: "状态轨待确认。",
      applying: "正在写入，240 毫秒。",
      accepted: "已接受，未写入；磁盘上仍是旧内容。",
      saved: "已保存，时间轴加一。",
      conflict: "目标块已在提案后变化，接受已禁用。",
    };
    elements.live.textContent = messages[state.phase];
  };

  const render = (previous?: LedgerState): void => {
    renderControls(previous);
    renderRail();
    renderStateList();
    if (previous) {
      renderReceipt();
      renderLive();
    }
  };

  const scheduleApply = (): void => {
    if (timer !== null) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = null;
      dispatch({ type: "apply_done" });
    }, LEDGER_APPLY_MS);
  };

  const dispatch = (event: LedgerEvent): void => {
    const previous = state;
    const next = reduceLedger(state, event);
    if (next === state) return;
    state = next;
    render(previous);
    if (event.type === "accept") scheduleApply();
    if ((event.type === "reset" || event.type === "conflict") && timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
  };

  elements.controls.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("[data-ledger-action]");
    if (!button || button.disabled) return;
    const action = button.dataset.ledgerAction;
    if (action === "accept" || action === "save" || action === "conflict" || action === "reset") {
      dispatch({ type: action });
    }
  });

  // 水合：只替换控件与高亮，不动静态收据，避免首屏重排。
  render();
}
