import type { ToolCallView } from "../../store/agStore";

/**
 * 写作工作台自然语言映射层（P0/P1 信息流降噪）：
 * 将内部工具名、原始参数与错误诊断转化为写作者可读的中文表述，
 * 避免英文工具名、截断 JSON 与协议枚举直接暴露在对话主视图中。
 */

const TOOL_VERB_MAP: Record<string, string> = {
  list_docs: "浏览工作区文稿",
  workspace_glob: "查找相关文件",
  search_text: "检索文稿内容",
  read_doc: "查阅文稿",
  list_blocks: "分析文档结构",
  list_tables: "查看表格结构",
  list_images: "查看文稿图片",
  propose_edit: "起草修改建议",
  edit_blocked: "说明暂无法修改的原因",
  import_image_asset: "导入图片素材",
  plan_workspace_operation: "规划文件操作",
  propose_decision: "等待你的确认",
  web_search: "搜索公开网页",
  web_fetch: "读取网页正文",
  compare_docs: "对比文稿差异",
  read_doc_history: "查阅历史版本",
  kb_search: "检索本地知识库",
  list_templates: "查看写作模板",
  load_template: "加载写作模板",
  read_spreadsheet_overview: "查看表格概览",
  read_spreadsheet_range: "读取表格数据",
  read_image: "查看图片内容",
  propose_format_convert: "生成格式转换提案",
  compute_math: "精确计算公式",
  compute_stats: "统计分析数据",
  ask_user_question: "向你发起结构化澄清",
  present_deliverables: "核验并整理交付清单",
};

const TOOL_DONE_VERB_MAP: Record<string, string> = {
  list_docs: "浏览工作区",
  workspace_glob: "查找文件",
  search_text: "检索文稿",
  read_doc: "查阅文稿",
  list_blocks: "分析文档结构",
  list_tables: "查看表格",
  list_images: "查看图片",
  propose_edit: "起草修改建议",
  edit_blocked: "标注受阻项",
  import_image_asset: "导入图片",
  plan_workspace_operation: "规划文件操作",
  propose_decision: "发起确认",
  web_search: "搜索网页",
  web_fetch: "读取网页",
  compare_docs: "对比文稿",
  read_doc_history: "查阅历史",
  kb_search: "检索知识库",
  list_templates: "查看模板",
  load_template: "加载模板",
  read_spreadsheet_overview: "查看表格概览",
  read_spreadsheet_range: "读取表格数据",
  read_image: "查看图片",
  propose_format_convert: "生成转换提案",
  compute_math: "精确计算",
  compute_stats: "统计分析",
  ask_user_question: "发起澄清",
  present_deliverables: "整理交付清单",
};

/**
 * @GOV
 * codes:    UTIL-AG-AG-TURN-003
 * type:     UTIL
 * chain:    AG-TURN
 * rules:    []
 * boundary: in=ToolName | out=HumanizedToolName | does_not=own_decision
 */
export function humanizeToolName(name: string): string {
  return TOOL_VERB_MAP[name] ?? "处理文稿步骤";
}

function basenameOf(raw: string): string {
  const normalized = raw.replace(/\\/g, "/").replace(/\/+$/, "");
  const idx = normalized.lastIndexOf("/");
  return idx >= 0 ? normalized.slice(idx + 1) : normalized;
}

function clipLabel(raw: string, max = 38): string {
  const trimmed = raw.trim().replace(/\s+/g, " ");
  if (trimmed.length <= max) return trimmed;
  return `${trimmed.slice(0, max - 1)}…`;
}

/** 从工具调用参数中提取单行人类可读目标（绝不输出原始 JSON 片段）。 */
/**
 * @GOV
 * codes:    UTIL-AG-AG-TURN-004
 * type:     UTIL
 * chain:    AG-TURN
 * rules:    []
 * boundary: in=ToolNameAndParams | out=HumanizedParamSummary | does_not=own_decision
 */
export function humanizeToolParams(
  _toolName: string,
  params?: Record<string, unknown>,
): string | undefined {
  if (!params || typeof params !== "object") return undefined;
  const pathVal = params.path ?? params.rel_path ?? params.relPath ?? params.target_path ?? params.file_path;
  if (typeof pathVal === "string" && pathVal.trim()) {
    return clipLabel(basenameOf(pathVal));
  }
  const queryVal = params.query ?? params.keyword ?? params.pattern;
  if (typeof queryVal === "string" && queryVal.trim()) {
    return `「${clipLabel(queryVal, 28)}」`;
  }
  const titleVal = params.title ?? params.summary ?? params.reason;
  if (typeof titleVal === "string" && titleVal.trim()) {
    return clipLabel(titleVal);
  }
  return undefined;
}

/** 清理历史/旧数据中可能残留的原始 JSON、英文工具名、错误码或协议套话，只保留简洁人读摘要。 */
/**
 * @GOV
 * codes:    UTIL-AG-AG-TURN-005
 * type:     UTIL
 * chain:    AG-TURN
 * rules:    []
 * boundary: in=RawToolDetail | out=SanitizedToolDetailOrUndefined | does_not=own_decision
 */
export function sanitizeToolDetail(detail?: string): string | undefined {
  if (!detail) return undefined;
  const trimmed = detail.trim();
  if (!trimmed) return undefined;
  // 隐藏原始 JSON 对象/数组片段
  if ((trimmed.startsWith("{") || trimmed.startsWith("[")) && trimmed.includes('"')) {
    return undefined;
  }
  // 剥离内部诊断尾巴、错误码与英文工具名前缀
  const stripped = trimmed
    .replace(/（诊断阶段：[^）]*）/g, "")
    .replace(/·\s*请求受阻\s*\[[A-Z0-9_:-]+\][^·]*/g, "")
    .replace(/\[[A-Z0-9_:-]+\]/g, "")
    .replace(/^[a-z][a-z0-9_]{2,}\s+(?=请求受阻|执行失败|未完成|已)/i, "")
    .replace(/\s*·\s*只读调用完成。?$/g, "")
    .replace(/\s*只读调用完成。?$/g, "")
    .replace(/\s*·\s*已生成修改建议；不代表预览、接受或保存。?$/g, "")
    .replace(/\s*已生成修改建议；不代表预览、接受或保存。?$/g, "")
    .replace(/\s*；不代表业务成功。?$/g, "")
    .trim();
  if (!stripped) return undefined;
  return clipLabel(stripped, 56);
}

/** 将一组连续工具调用折叠为一句自然语言总览。 */
/**
 * @GOV
 * codes:    UTIL-AG-AG-TURN-006
 * type:     UTIL
 * chain:    AG-TURN
 * rules:    []
 * boundary: in=ToolCallList | out=ToolGroupSummary | does_not=own_decision
 */
export function summarizeToolGroup(tools: ToolCallView[]): {
  label: string;
  executing: boolean;
  hasFailure: boolean;
} {
  const executingTool = tools.find((t) => t.state === "executing" || t.state === "pending");
  const failedCount = tools.filter(
    (t) => t.state === "failed" || t.executionReceipt?.executionStatus === "rejected",
  ).length;

  if (executingTool) {
    const target = sanitizeToolDetail(executingTool.detail);
    const verb = humanizeToolName(executingTool.name);
    return {
      label: target ? `正在${verb} · ${target}` : `正在${verb}…`,
      executing: true,
      hasFailure: failedCount > 0,
    };
  }

  // 按出现频次排序，取前 2 个自然语言动作
  const counts = new Map<string, number>();
  for (const t of tools) {
    const verb = TOOL_DONE_VERB_MAP[t.name] ?? "处理文稿";
    counts.set(verb, (counts.get(verb) ?? 0) + 1);
  }
  const topVerbs = Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([verb]) => verb)
    .join("、");

  return {
    label: `已${topVerbs.replace(/^已/, "")}`,
    executing: false,
    hasFailure: failedCount > 0,
  };
}

/** 将错误消息拆分为「面向用户的自然语言主文案」与「可展开的技术详情」。 */
/**
 * @GOV
 * codes:    UTIL-AG-AG-TURN-007
 * type:     UTIL
 * chain:    AG-TURN
 * rules:    []
 * boundary: in=RawErrorText | out=FriendlyErrorParts | does_not=own_decision
 */
export function splitFriendlyError(raw: string): {
  headline: string;
  technicalDetail?: string;
} {
  const trimmed = raw.trim();
  const codeMatch = trimmed.match(/^\[([A-Z0-9_:-]+)\]\s*/);
  const diagMatch = trimmed.match(/（诊断阶段：[^）]*）/);
  let headline = trimmed;
  const techParts: string[] = [];
  if (codeMatch) {
    techParts.push(`错误码：${codeMatch[1]}`);
    headline = headline.slice(codeMatch[0].length);
  }
  if (diagMatch) {
    techParts.push(diagMatch[0].replace(/^（|）$/g, ""));
    headline = headline.replace(diagMatch[0], "").trim();
  }
  if (!headline) {
    headline = "本次请求未能顺利完成，请稍后重试。";
  }
  return {
    headline,
    technicalDetail: techParts.length > 0 ? techParts.join(" · ") : undefined,
  };
}

/** 识别运行中「补充纠偏」消息，剥离方括号前缀用于轻量徽标展示。 */
/**
 * @GOV
 * codes:    UTIL-AG-AG-TURN-008
 * type:     UTIL
 * chain:    AG-TURN
 * rules:    []
 * boundary: in=UserContentText | out=SteerParseResult | does_not=own_decision
 */
export function parseSteerUserContent(content: string): { isSteer: boolean; body: string } {
  if (content.startsWith("[补充纠偏] ")) {
    return { isSteer: true, body: content.slice("[补充纠偏] ".length) };
  }
  return { isSteer: false, body: content };
}
