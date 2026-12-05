/**
 * WEB / M1 · 首屏文稿与三条预置提案
 *
 * 这里是《合页》的唯一内容源（互动态）。site/index.html 保留同一份初始
 * 文稿与 proposal 01 的行内 diff，作为无 JS 静态页；两边由测试约束。
 */

export type DiffKind = "same" | "del" | "ins";

export interface DiffSegment {
  kind: DiffKind;
  text: string;
}

export interface EssayBlock {
  id: string;
  text: string;
}

export interface HeroProposal {
  id: string;
  anchor: string;
  order: number;
  cardTitle: string;
  kindLabel: "改写" | "追加" | "插入";
  location: string;
  before: string;
  after: string;
  segments: DiffSegment[];
}

export const ESSAY: readonly EssayBlock[] = [
  { id: "p1", text: "门被推开的时候，合页不发出声音。" },
  { id: "p2", text: "它只负责让两页对齐，然后退回到结构里。开向哪边，从来不是它决定的。" },
  { id: "p3", text: "写作大概也是这样：重要的不是替你写，而是让每一次改动都能被看见。" },
  { id: "p4", text: "看见之后，还要能停下。能拒绝，才算真正看见。" },
  { id: "p5", text: "所以我把校样留在桌上，而不是把成稿塞进抽屉。" },
  { id: "p6", text: "合页不写字。它只保证门能开，也能合。" },
];

export const PROPOSALS: readonly HeroProposal[] = [
  {
    id: "p2-tighten",
    anchor: "p2",
    order: 1,
    cardTitle: "收紧第 2 段",
    kindLabel: "改写",
    location: "段落 2 · b_7f3a",
    before: "它只负责让两页对齐，然后退回到结构里。开向哪边，从来不是它决定的。",
    after: "它只让两页对齐，然后退回结构里。开向哪边，是门的事。",
    segments: [
      { kind: "same", text: "它" },
      { kind: "del", text: "只负责" },
      { kind: "ins", text: "只" },
      { kind: "same", text: "让两页对齐，然后退回" },
      { kind: "del", text: "到" },
      { kind: "same", text: "结构里。开向哪边，" },
      { kind: "del", text: "从来不是它决定的。" },
      { kind: "ins", text: "是门的事。" },
    ],
  },
  {
    id: "p3-append",
    anchor: "p3",
    order: 2,
    cardTitle: "补上拒绝",
    kindLabel: "追加",
    location: "段落 3 · b_2c91",
    before: "写作大概也是这样：重要的不是替你写，而是让每一次改动都能被看见。",
    after: "写作大概也是这样：重要的不是替你写，而是让每一次改动都能被看见，也能被拒绝。",
    segments: [
      { kind: "same", text: "写作大概也是这样：重要的不是替你写，而是让每一次改动都能被看见" },
      { kind: "ins", text: "，也能被拒绝" },
      { kind: "same", text: "。" },
    ],
  },
  {
    id: "p1-insert",
    anchor: "p1",
    order: 3,
    cardTitle: "补上回程",
    kindLabel: "插入",
    location: "段落 1 · b_9e04",
    before: "门被推开的时候，合页不发出声音。",
    after: "门被推开，又合上的时候，合页不发出声音。",
    segments: [
      { kind: "same", text: "门被推开" },
      { kind: "ins", text: "，又合上" },
      { kind: "same", text: "的时候，合页不发出声音。" },
    ],
  },
];

export function proposalForAnchor(anchor: string): HeroProposal | undefined {
  return PROPOSALS.find((proposal) => proposal.anchor === anchor);
}
