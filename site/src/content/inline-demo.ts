/**
 * WEB / M2 · 第三幕局部修改的预置内容
 *
 * 不调用模型；四条结果都是本地常量。纠错刻意保持“无修改”，
 * 用来展示工具可以什么都不做。
 */

export type InlineInstruction = "polish" | "tighten" | "expand" | "correct";

export interface InlineResult {
  label: string;
  text: string;
  noChange?: boolean;
  message?: string;
}

export const INLINE_TARGET = "然后退回到结构里。";

export const INLINE_RESULTS: Record<InlineInstruction, InlineResult> = {
  polish: {
    label: "润色",
    text: "随后退回结构里。",
  },
  tighten: {
    label: "精简",
    text: "然后退回结构里。",
  },
  expand: {
    label: "扩写",
    text: "等门停稳，再退回结构里。",
  },
  correct: {
    label: "纠错",
    text: "",
    noChange: true,
    message: "未发现错别字或标点问题。",
  },
};

export const INLINE_GENERATE_MS = 400;
export const APPLIED_STATUS = "已替换选区 · 0 条待裁决 · 未产生 DiffCard";
