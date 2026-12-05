/**
 * WEB / M1 · 首屏交互岛
 *
 * 只增强 site/index.html 的首屏：静态稿纸与 pending 卡是可读的初始态，
 * 本文件负责按钮、240ms 接受进度、队列未保存标记、键盘与 aria-live。
 * 不改写文案、不发网络请求。
 */

import { ESSAY, PROPOSALS, proposalForAnchor, type HeroProposal } from "../content/proposals";
import {
  APPLY_MS,
  acceptedIndexes,
  activeStatus,
  canSave,
  createInitialState,
  hasNextProposal,
  isFinished,
  keyToHeroEvent,
  reduceHero,
  rejectedCount,
  savedCount,
  type HeroEvent,
  type HeroState,
  type HeroStatus,
} from "./state";

interface HeroElements {
  card: HTMLElement;
  count: HTMLElement;
  badge: HTMLElement;
  title: HTMLElement;
  location: HTMLElement;
  before: HTMLElement;
  after: HTMLElement;
  actions: HTMLElement;
  queue: HTMLElement;
  queueBadge: HTMLElement;
  queueText: HTMLElement;
  queueSave: HTMLButtonElement;
  summary: HTMLElement;
  sumSaved: HTMLElement;
  sumRejected: HTMLElement;
  reset: HTMLButtonElement;
  essay: HTMLElement;
  essayToggle: HTMLButtonElement;
  live: HTMLElement;
}

const STATUS_TEXT: Record<HeroStatus, string> = {
  idle: "—",
  pending: "待确认",
  applying: "写入中",
  accepted: "已接受 · 待保存",
  saved: "已保存",
  rejected: "已拒绝",
};

function formatCount(index: number): string {
  return `提案 ${String(index + 1).padStart(2, "0")} / ${String(PROPOSALS.length).padStart(2, "0")}`;
}

function collectElements(root: Element): HeroElements | null {
  const pick = <T extends Element>(selector: string): T | null => root.querySelector<T>(selector);
  const elements = {
    card: pick<HTMLElement>('[data-hero="card"]'),
    count: pick<HTMLElement>('[data-hero="count"]'),
    badge: pick<HTMLElement>('[data-hero="badge"]'),
    title: pick<HTMLElement>('[data-hero="title"]'),
    location: pick<HTMLElement>('[data-hero="location"]'),
    before: pick<HTMLElement>('[data-hero="before"]'),
    after: pick<HTMLElement>('[data-hero="after"]'),
    actions: pick<HTMLElement>('[data-hero="actions"]'),
    queue: pick<HTMLElement>('[data-hero="queue"]'),
    queueBadge: pick<HTMLElement>('[data-hero="queue-badge"]'),
    queueText: pick<HTMLElement>('[data-hero="queue-text"]'),
    queueSave: pick<HTMLButtonElement>('[data-hero="queue-save"]'),
    summary: pick<HTMLElement>('[data-hero="summary"]'),
    sumSaved: pick<HTMLElement>('[data-hero="sum-saved"]'),
    sumRejected: pick<HTMLElement>('[data-hero="sum-rejected"]'),
    reset: pick<HTMLButtonElement>('[data-hero="reset"]'),
    essay: pick<HTMLElement>('[data-hero="essay"]'),
    essayToggle: pick<HTMLButtonElement>('[data-hero="essay-toggle"]'),
    live: pick<HTMLElement>('[data-hero="live"]'),
  };
  return Object.values(elements).every(Boolean) ? (elements as HeroElements) : null;
}

function proposalAt(state: HeroState): HeroProposal {
  return PROPOSALS[state.index];
}

function displayStatus(status: HeroStatus): string {
  if (status === "applying") return "pending";
  if (status === "accepted" || status === "saved") return "settled";
  return status;
}

function essaySignature(state: HeroState): string {
  return `${state.index}:${state.statuses.map(displayStatus).join(",")}`;
}

function makeButton(label: string, action: string, className: string): HTMLButtonElement {
  const button = document.createElement("button");
  button.type = "button";
  button.className = className;
  button.dataset.action = action;
  button.textContent = label;
  return button;
}

export function mountHero(root: HTMLElement): void {
  if (root.dataset.mounted === "true") return;
  const elements = collectElements(root);
  if (!elements) {
    console.warn("[hero] 首屏交互标记不完整，保持静态页。");
    return;
  }
  root.dataset.mounted = "true";

  let state = createInitialState();
  let timer: number | null = null;

  const scheduleApply = (): void => {
    if (timer !== null) window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      timer = null;
      dispatch({ type: "apply_done" });
    }, APPLY_MS);
  };

  const dispatch = (event: HeroEvent): void => {
    const previous = state;
    const next = reduceHero(state, event);
    if (next === state) return;
    state = next;
    render(previous);
    if (event.type === "accept") scheduleApply();
    if (event.type === "reset" && timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
  };

  const render = (previous?: HeroState): void => {
    renderCard();
    renderQueue();
    renderSummary();
    if (previous && essaySignature(previous) !== essaySignature(state)) renderEssay();
    if (previous) {
      focusAfterRender(previous);
      renderLive(previous);
    }
  };

  const renderCard = (): void => {
    const proposal = proposalAt(state);
    const status = activeStatus(state);
    elements.card.className = `review is-${status}`;
    elements.count.textContent = formatCount(state.index);
    elements.badge.className = `badge badge-${status}`;
    elements.badge.textContent = STATUS_TEXT[status];
    elements.title.textContent = proposal.cardTitle;

    const [locationLabel, blockId] = proposal.location.split(" · ");
    elements.location.textContent = `${locationLabel} · `;
    const code = document.createElement("code");
    code.textContent = blockId ?? "";
    elements.location.append(code);

    elements.before.textContent = proposal.before;
    elements.after.textContent = proposal.after;

    elements.actions.replaceChildren();
    if (status === "pending") {
      elements.actions.append(
        makeButton("接受 ⏎", "accept", "review-btn review-btn-accept"),
        makeButton("拒绝 ⌫", "reject", "review-btn review-btn-ghost"),
      );
    } else if (status === "applying") {
      const label = document.createElement("span");
      label.className = "review-apply-label";
      label.textContent = "写入中…";
      const bar = document.createElement("span");
      bar.className = "review-progress";
      bar.setAttribute("aria-hidden", "true");
      bar.append(document.createElement("span"));
      elements.actions.append(label, bar);
    } else if (status === "accepted") {
      elements.actions.append(
        makeButton("保存 ⌘S", "save", "review-btn review-btn-save"),
      );
      if (hasNextProposal(state)) {
        elements.actions.append(makeButton("下一条 →", "next", "review-btn review-btn-ghost"));
      }
    } else if (hasNextProposal(state)) {
      elements.actions.append(makeButton("下一条 →", "next", "review-btn review-btn-ghost"));
    } else if (isFinished(state)) {
      const finished = document.createElement("span");
      finished.className = "review-placeholder";
      finished.textContent = "三条已裁决";
      elements.actions.append(finished);
    }
  };

  const focusAction = (action: string): boolean => {
    const button = elements.actions.querySelector<HTMLButtonElement>(`button[data-action="${action}"]`);
    if (!button) return false;
    button.focus();
    return true;
  };

  const focusAfterRender = (previous: HeroState): void => {
    const status = activeStatus(state);
    const previousStatus = previous.statuses[previous.index];
    if (status === "accepted" && previousStatus === "applying") {
      focusAction("save");
    } else if (previous.index !== state.index) {
      focusAction("accept");
    } else if ((status === "saved" || status === "rejected") && previousStatus !== status) {
      if (!focusAction("next") && isFinished(state)) elements.reset.focus();
    } else if (state.savedSeq > previous.savedSeq) {
      if (!focusAction("accept")) elements.card.focus();
    }
  };

  const renderQueue = (): void => {
    const accepted = acceptedIndexes(state).length;
    const saved = savedCount(state);
    if (accepted > 0) {
      elements.queue.hidden = false;
      elements.queueBadge.className = "review-queue-badge is-pending";
      elements.queueBadge.textContent = "待保存";
      elements.queueText.textContent = `${accepted} 条未写入`;
      elements.queueSave.hidden = activeStatus(state) === "accepted";
    } else if (saved > 0) {
      elements.queue.hidden = false;
      elements.queueBadge.className = "review-queue-badge is-saved";
      elements.queueBadge.textContent = "已保存";
      elements.queueText.textContent = `${saved} 条 · 时间轴 #${state.savedSeq}`;
      elements.queueSave.hidden = true;
    } else {
      elements.queue.hidden = true;
    }
  };

  const renderSummary = (): void => {
    const finished = isFinished(state);
    elements.summary.hidden = !finished;
    if (!finished) return;
    elements.sumSaved.textContent = String(savedCount(state));
    elements.sumRejected.textContent = String(rejectedCount(state));
  };

  const renderLive = (previous?: HeroState): void => {
    if (previous && state.savedSeq > previous.savedSeq) {
      elements.live.textContent = `已保存 ${state.savedSeq - previous.savedSeq} 条，时间轴 #${state.savedSeq}。`;
      return;
    }
    const status = activeStatus(state);
    const index = state.index + 1;
    const unsaved = acceptedIndexes(state).length;
    const queued = unsaved > 0 && status !== "accepted" ? ` 另有 ${unsaved} 条待保存。` : "";
    if (isFinished(state)) {
      elements.live.textContent = `三条都裁决完了。已保存 ${savedCount(state)} 条，已拒绝 ${rejectedCount(state)} 条。`;
      return;
    }
    if (status === "applying") {
      elements.live.textContent = `提案 ${index} 正在写入。${queued}`;
      return;
    }
    if (status === "accepted") {
      elements.live.textContent = `提案 ${index} 已接受，等待保存。`;
      return;
    }
    if (status === "saved") {
      elements.live.textContent = `提案 ${index} 已保存，时间轴 #${state.savedSeq}。${queued}`;
      return;
    }
    if (status === "rejected") {
      elements.live.textContent = `提案 ${index} 已拒绝。${queued}`;
      return;
    }
    elements.live.textContent = `提案 ${index} 待确认。${queued}`;
  };

  const renderEssay = (): void => {
    const active = proposalAt(state);
    const nodes = ESSAY.map((block) => {
      const proposal = proposalForAnchor(block.id);
      const proposalIndex = proposal ? PROPOSALS.indexOf(proposal) : -1;
      const status = proposalIndex >= 0 ? state.statuses[proposalIndex] : "idle";
      const paragraph = document.createElement("p");
      paragraph.dataset.block = block.id;
      paragraph.dataset.active = block.id === active.anchor ? "true" : "false";

      if ((status === "pending" || status === "applying") && proposal) {
        paragraph.classList.add("is-pending");
        for (const segment of proposal.segments) {
          if (segment.kind === "same") {
            paragraph.append(document.createTextNode(segment.text));
            continue;
          }
          const mark = document.createElement(segment.kind === "del" ? "del" : "ins");
          mark.textContent = segment.text;
          paragraph.append(mark);
        }
        return paragraph;
      }

      if (proposal && (status === "accepted" || status === "saved")) {
        paragraph.textContent = proposal.after;
        return paragraph;
      }
      if (proposal && status === "rejected") {
        paragraph.textContent = proposal.before;
        return paragraph;
      }
      paragraph.textContent = block.text;
      return paragraph;
    });
    elements.essay.replaceChildren(...nodes);
    elements.essay.dataset.activeBlock = active.anchor;
  };

  elements.actions.addEventListener("click", (event) => {
    const button = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-action]");
    if (!button) return;
    const action = button.dataset.action;
    if (action === "accept" || action === "reject" || action === "save" || action === "next") {
      dispatch({ type: action });
    }
  });

  elements.queueSave.addEventListener("click", () => {
    dispatch({ type: "save" });
  });

  elements.reset.addEventListener("click", () => {
    elements.essay.classList.remove("is-expanded");
    elements.essayToggle.setAttribute("aria-expanded", "false");
    elements.essayToggle.textContent = "读全文";
    dispatch({ type: "reset" });
  });

  elements.essayToggle.addEventListener("click", () => {
    const expanded = elements.essay.classList.toggle("is-expanded");
    elements.essayToggle.setAttribute("aria-expanded", String(expanded));
    elements.essayToggle.textContent = expanded ? "收起" : "读全文";
  });

  root.addEventListener("keydown", (event) => {
    const target = event.target as HTMLElement;
    const targetIsControl = Boolean(
      target.closest("button, a, input, textarea, select, [contenteditable='true']"),
    );
    const mapped = keyToHeroEvent({
      key: event.key,
      metaKey: event.metaKey,
      ctrlKey: event.ctrlKey,
      targetIsControl,
    });
    if (!mapped) return;
    if (mapped.type === "accept" && activeStatus(state) !== "pending") return;
    if (mapped.type === "reject" && activeStatus(state) !== "pending") return;
    if (mapped.type === "save" && !canSave(state)) return;
    event.preventDefault();
    dispatch(mapped);
  });

  // 水合：不重绘稿纸，只把静态占位替换成同高按钮，避免首屏 CLS。
  renderCard();
  renderQueue();
  renderSummary();
}
