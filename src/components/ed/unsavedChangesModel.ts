/**
 * 未保存改动（Unsaved Changes）跨宿主共享模型与轻量文本新增区间计算。
 * - DOCX / MD / HTML：按块计算行内新增/改写字符区间，前端仅高亮新增部分；
 * - PPTX：按幻灯片对象对比文本/几何变化；
 * - XLSX：按工作表单元格对比值/公式变化。
 */

export interface TextAddedRange {
  /** 在 after 字符串中的起始字符偏移（含） */
  start: number;
  /** 在 after 字符串中的结束字符偏移（不含） */
  end: number;
}

export interface UnsavedChangeItem {
  id: string;
  /** 位置标签（如 "段落 #3" / "第 2 页 · 标题" / "Sheet1!B4"） */
  locationLabel: string;
  /** 新增或改写后的关键内容摘要 */
  addedText: string;
  /** 本处新增/改写的字符数（用于字数统计） */
  addedCharCount: number;
  /** 是否支持单条还原 */
  revertable: boolean;
}

export interface UnsavedChangesController {
  /** 当前文档是否处于脏态（存在未保存改动） */
  hasChanges: boolean;
  /** 是否已开启画布绿增高亮 */
  highlightEnabled: boolean;
  /** 切换画布绿增高亮 */
  onToggleHighlight: () => void;
  /** 全部未保存改动条目列表 */
  items: UnsavedChangeItem[];
  /** 当前明确聚焦的改动条目 ID（用于「还原此项」保护与高亮聚焦框） */
  focusedId: string | null;
  /** 顶部统计摘要文案（如 "3 处改动 · 新增 +42 字"） */
  summaryText: string;
  /** 跳转到指定条目并设为当前聚焦项 */
  onFocusItem: (id: string) => void;
  /** 上一处 / 下一处导航 */
  onStep: (delta: -1 | 1) => void;
  /** 还原指定条目（未传 id 时还原当前聚焦项）；走标准编辑事务可 ⌘Z 撤销 */
  onRevertItem: (id?: string) => void;
  /** 就地保存文档 */
  onSave?: () => void;
}

/**
 * 计算 `before -> after` 中真正新增或改写的字符区间（合并相邻片段）。
 * 先剥离公共前后缀以实现常见编辑 O(n) 极速计算，再对中间差异段做轻量 LCS 精确提取新增片段。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-423
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=DocSnapshots | out=AddedRangeList | does_not=own_decision
 */
export function computeAddedRanges(before: string, after: string): TextAddedRange[] {
  if (after === before || after.length === 0) return [];
  if (before.length === 0) return [{ start: 0, end: after.length }];

  let prefix = 0;
  const minLen = Math.min(before.length, after.length);
  while (prefix < minLen && before.charCodeAt(prefix) === after.charCodeAt(prefix)) {
    prefix += 1;
  }

  let suffix = 0;
  const maxSuffix = minLen - prefix;
  while (
    suffix < maxSuffix &&
    before.charCodeAt(before.length - 1 - suffix) === after.charCodeAt(after.length - 1 - suffix)
  ) {
    suffix += 1;
  }

  const midBefore = before.slice(prefix, before.length - suffix);
  const midAfterStart = prefix;
  const midAfterEnd = after.length - suffix;
  if (midAfterEnd <= midAfterStart) return [];

  const midAfter = after.slice(midAfterStart, midAfterEnd);
  if (midBefore.length === 0) {
    return [{ start: midAfterStart, end: midAfterEnd }];
  }

  // 超长段落差异兜底：避免 O(N*M) 内存膨胀，直接标记中间变更区间
  if (midBefore.length * midAfter.length > 160_000) {
    return [{ start: midAfterStart, end: midAfterEnd }];
  }

  // 标准 DP LCS：仅标出 midAfter 中未匹配到 midBefore 的新增字符
  const m = midBefore.length;
  const n = midAfter.length;
  const dp = new Uint16Array((m + 1) * (n + 1));
  const stride = n + 1;
  for (let i = m - 1; i >= 0; i -= 1) {
    const chA = midBefore.charCodeAt(i);
    const rowOff = i * stride;
    const nextRowOff = (i + 1) * stride;
    for (let j = n - 1; j >= 0; j -= 1) {
      if (chA === midAfter.charCodeAt(j)) {
        dp[rowOff + j] = dp[nextRowOff + j + 1] + 1;
      } else {
        const down = dp[nextRowOff + j];
        const right = dp[rowOff + j + 1];
        dp[rowOff + j] = down >= right ? down : right;
      }
    }
  }

  const ranges: TextAddedRange[] = [];
  let i = 0;
  let j = 0;
  while (j < n) {
    if (i < m && midBefore.charCodeAt(i) === midAfter.charCodeAt(j)) {
      i += 1;
      j += 1;
    } else if (i < m && dp[(i + 1) * stride + j] >= dp[i * stride + (j + 1)]) {
      i += 1;
    } else {
      const absIdx = midAfterStart + j;
      const last = ranges[ranges.length - 1];
      if (last && last.end === absIdx) {
        last.end = absIdx + 1;
      } else {
        ranges.push({ start: absIdx, end: absIdx + 1 });
      }
      j += 1;
    }
  }
  return ranges;
}
