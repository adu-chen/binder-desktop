/**
 * PPTX · 定向 AG 回合的提示词构造（纯函数）。
 *
 * 红线：提示词只允许 AG 走 `propose_edit(operation="slide_ops")`，最终由 PendingDiff
 * 审阅卡裁决；这里不包含任何写盘指令，也不伪造模型响应。
 */

import type { PptxAiScope } from "./PptxInlineAiPopover";

const BASE_RULES = [
  '只允许通过 propose_edit(operation="slide_ops") 提交修改；禁止任何其他写盘方式。',
  "不要自行保存；把修改留在审阅卡，由用户接受或拒绝。",
  "不确定目标对象时先用 read_doc 读取该页确认 refId 与当前内容。",
];

function excerpt(text: string | null | undefined, limit = 320): string {
  const value = (text ?? "").replace(/\s+/g, " ").trim();
  if (!value) return "（无文本内容）";
  return value.length > limit ? `${value.slice(0, limit)}…` : value;
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-412
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=RewritePromptInput | out=InlineRewritePrompt | does_not=own_decision
 */
export function buildInlineRewritePrompt(args: {
  relPath: string;
  scope: PptxAiScope;
  instruction: string;
}): string {
  const { relPath, scope, instruction } = args;
  const lines: string[] = [
    "【PPTX 局部改写任务】",
    ...BASE_RULES,
    `目标文件：${relPath}`,
  ];
  if (scope.kind === "object") {
    lines.push(
      `目标页：${scope.refId.slidePart}`,
      `目标对象：${scope.name}（kind=${scope.objectKind}，shapeId=${scope.refId.shapeId}，groupPath=${scope.refId.groupPath.join("/") || "无"}）`,
      `当前文本：${excerpt(scope.text)}`,
      `当前几何：x=${scope.x}, y=${scope.y}, cx=${scope.cx}, cy=${scope.cy}（EMU）`,
      `用户指令：${instruction}`,
      "范围约束：只改这个对象；不要改动同页其他对象，也不要跨页修改。",
    );
  } else {
    lines.push(
      `目标页：第 ${scope.slideIndex} 页（${scope.slidePart}）`,
      `页面标题：${scope.title || "（无标题）"}`,
      `备注：${excerpt(scope.notesText, 200)}`,
      `用户指令：${instruction}`,
      "范围约束：只改这一页；不要改动其他页；如需新增对象，使用 insert_textbox / insert_shape 并给出明确坐标。",
    );
  }
  return lines.join("\n");
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-413
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=OutlinePromptInput | out=OutlineAiPrompt | does_not=own_decision
 */
export function buildOutlineAiPrompt(args: {
  relPath: string;
  topic: string;
  pages: number;
  insertAfterSlidePart?: string;
  themeName?: string | null;
}): string {
  const { relPath, topic, pages, insertAfterSlidePart, themeName } = args;
  const lines = [
    "【PPTX 大纲生成任务】",
    ...BASE_RULES,
    `目标文件：${relPath}`,
    `主题/需求：${topic}`,
    `目标页数：${Math.min(20, Math.max(1, pages))}（1–20）`,
    `插入位置：${insertAfterSlidePart ? `页 ${insertAfterSlidePart} 之后` : "文稿末尾"}`,
    "执行要求：调用 propose_edit(operation=\"slide_ops\")，ops 使用 generate_outline_slides：",
    '  {"kind":"generate_outline_slides","slides":[{"title":"...","bullets":["..."]}],"insertAfterSlidePart":"..."}',
    "slides 的每一页标题必须具体，要点 2–5 条；不要生成空页或占位页。",
  ];
  if (themeName) {
    lines.push(
      `风格：如果存在 apply_deck_uniform_style 能力，可附带一次统一风格 op（参考预设：${themeName}）；否则忽略风格要求，不要改母版。`,
    );
  } else {
    lines.push("风格：不指定；不要附带 apply_deck_uniform_style。");
  }
  lines.push("只提交一条 PendingDiff，便于用户一次性接受或拒绝。");
  return lines.join("\n");
}
