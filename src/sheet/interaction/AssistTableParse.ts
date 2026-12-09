/**
 * WP-3.4 · XLSX 局部 AI 结果解析：把模型返回的纯文本/TSV/Markdown 表格规范化为二维字符串矩阵，
 * 供 `buildMatrixPastePatches` 从选区左上角粘贴。纯函数，不读 store、不发 IPC。
 *
 * 解析优先级：
 * 1. 去掉 ``` 围栏与首尾空白；
 * 2. 若主体以 `|` 开头的行占多数 → 按 Markdown 表格解析（丢弃 `---` 分隔行、还原 `\|`）；
 * 3. 否则按行切分：含制表符 → TSV 多列；否则单列。
 */

const DEFAULT_MAX_ROWS = 200;
const DEFAULT_MAX_COLS = 64;

export interface AssistTableParseResult {
  rows: string[][];
  /** 是否解析出多列（用于判断模型是否真的返回了表格）。 */
  lookedLikeTable: boolean;
}

/** 去掉 Markdown 代码围栏与行首尾空白（模型偶尔无视"不要围栏"）。 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-276
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=AssistRawText | out=UnfencedText | does_not=own_decision
 */
export function stripAssistCodeFence(raw: string): string {
  const lines = raw.replace(/\r\n?/g, "\n").split("\n");
  if (lines.length >= 2 && /^\s*```/.test(lines[0] ?? "")) {
    lines.shift();
    while (lines.length > 0 && /^\s*```\s*$/.test(lines[lines.length - 1] ?? "")) {
      lines.pop();
    }
  }
  return lines.join("\n").trim();
}

function splitMarkdownRow(line: string): string[] {
  const trimmed = line.trim();
  const cells: string[] = [];
  let current = "";
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (ch === "\\" && trimmed[i + 1] === "|") {
      current += "|";
      i += 1;
      continue;
    }
    if (ch === "|") {
      cells.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  cells.push(current);
  if (cells.length > 0 && cells[0].trim() === "") cells.shift();
  if (cells.length > 0 && cells[cells.length - 1].trim() === "") cells.pop();
  return cells.map((cell) => cell.trim());
}

function isMarkdownSeparator(line: string): boolean {
  const cells = splitMarkdownRow(line);
  return cells.length > 0 && cells.every((cell) => /^:?-{2,}:?$/.test(cell.trim()));
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-277
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=AssistTableText | out=ParsedAssistTable | does_not=own_decision
 */
export function parseAssistTableText(
  raw: string,
  maxRows: number = DEFAULT_MAX_ROWS,
  maxCols: number = DEFAULT_MAX_COLS,
): AssistTableParseResult {
  const text = stripAssistCodeFence(raw);
  if (!text) return { rows: [], lookedLikeTable: false };
  const lines = text
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line.trim() !== "");
  const tableLines = lines.filter((line) => line.trim().startsWith("|"));
  const useMarkdown = tableLines.length > 0 && tableLines.length >= lines.length - 1;
  if (useMarkdown) {
    const rows = tableLines
      .filter((line) => !isMarkdownSeparator(line))
      .map(splitMarkdownRow)
      .slice(0, Math.max(0, maxRows))
      .map((row) => row.slice(0, Math.max(0, maxCols)));
    return { rows, lookedLikeTable: rows.some((row) => row.length > 1) };
  }
  const rows = lines
    .slice(0, Math.max(0, maxRows))
    .map((line) =>
      (line.includes("\t") ? line.split("\t") : [line])
        .map((cell) => cell.trim())
        .slice(0, Math.max(0, maxCols)),
    );
  return { rows, lookedLikeTable: rows.some((row) => row.length > 1) };
}
