/**
 * WP-3.3 · XLSX 提案变更摘要：把 `XlsxProposal.ops`（journal 算子）折叠为 DiffCard 可读的
 * 标签行与明细项。纯函数、不读 store、不触发 IPC；未知算子在摘要中忽略但不影响其他算子。
 *
 * 覆盖：单元格/样式补丁、合并区增量、布局增量（列宽/行高/冻结/隐藏/筛选/图表/条件格式/
 * 数据验证/页面设置/标签色）与结构检查点。
 */

import type { XlsxProposalOpView } from "../../services/xlsxService";

export interface XlsxProposalChangeItem {
  kind: string;
  label: string;
  sheetId: string;
}

export interface XlsxProposalChangeSummary {
  tags: string[];
  items: XlsxProposalChangeItem[];
  sheetIds: string[];
  cellCount: number;
  styleCellCount: number;
  hasStructuralOrLayout: boolean;
}

export interface XlsxProposalChangeSource {
  ops?: XlsxProposalOpView[] | null;
  patches?: Array<{ op?: string; sheetId?: string }> | null;
  touchedSheets?: string[] | null;
  hasStructuralOrLayout?: boolean | null;
  affectedCount?: number | null;
}

const MAX_TAGS = 6;

function layoutCount(value: unknown): number {
  if (Array.isArray(value)) return value.length;
  if (value == null) return 0;
  return 1;
}

function countEntries(value: Record<string, number> | null | undefined): number {
  return value && typeof value === "object" ? Object.keys(value).length : 0;
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-280
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=XlsxProposalChangeSource | out=XlsxProposalSummary | does_not=own_decision
 */
export function summarizeXlsxProposalChanges(
  source: XlsxProposalChangeSource,
): XlsxProposalChangeSummary {
  const ops = source.ops ?? [];
  const sheetIds: string[] = [];
  const items: XlsxProposalChangeItem[] = [];
  const tagSet = new Set<string>();
  let cellCount = 0;
  let styleCellCount = 0;
  let hasStructuralOrLayout = Boolean(source.hasStructuralOrLayout);

  const pushSheet = (sheetId?: string) => {
    if (sheetId && !sheetIds.includes(sheetId)) sheetIds.push(sheetId);
  };

  const addTag = (tag: string) => {
    if (tagSet.size < MAX_TAGS || tagSet.has(tag)) tagSet.add(tag);
  };

  for (const op of ops) {
    const kind = op.opKind ?? "";
    if (kind === "cellPatches") {
      for (const patch of op.patches ?? []) {
        pushSheet(op.sheetId);
        if (patch.op === "set_style") styleCellCount += 1;
        else cellCount += 1;
      }
      continue;
    }
    if (kind === "mergeDelta") {
      pushSheet(op.sheetId);
      hasStructuralOrLayout = true;
      const before = Array.isArray(op.beforeMerges) ? op.beforeMerges.length : 0;
      const after = Array.isArray(op.afterMerges) ? op.afterMerges.length : 0;
      const delta = after - before;
      const label = delta === 0 ? "合并区调整" : delta > 0 ? `合并区 +${delta}` : `合并区 ${delta}`;
      items.push({ kind: "merge", label, sheetId: op.sheetId ?? "" });
      addTag("合并区");
      continue;
    }
    if (kind === "layoutDelta") {
      pushSheet(op.sheetId);
      hasStructuralOrLayout = true;
      const after = op.after ?? {};
      const before = op.before ?? {};
      const sheetId = op.sheetId ?? "";
      const entries: Array<[string, string]> = [];
      if (countEntries(after.colWidths ?? undefined) > 0) {
        entries.push(["colWidths", `列宽 ×${countEntries(after.colWidths ?? undefined)}`]);
      }
      if (countEntries(after.rowHeights ?? undefined) > 0) {
        entries.push(["rowHeights", `行高 ×${countEntries(after.rowHeights ?? undefined)}`]);
      }
      if (after.freezeRow != null || after.freezeCol != null) {
        entries.push(["freeze", `冻结 ${after.freezeRow ?? 0} 行 / ${after.freezeCol ?? 0} 列`]);
      }
      const hiddenRows = after.hiddenRows?.length ?? 0;
      const hiddenCols = after.hiddenCols?.length ?? 0;
      const beforeHiddenRows = before.hiddenRows?.length ?? 0;
      const beforeHiddenCols = before.hiddenCols?.length ?? 0;
      if (after.hiddenRows != null || after.hiddenCols != null) {
        entries.push(
          hiddenRows === 0 && hiddenCols === 0 && (beforeHiddenRows > 0 || beforeHiddenCols > 0)
            ? ["hidden", `取消隐藏 ${beforeHiddenRows} 行 / ${beforeHiddenCols} 列`]
            : ["hidden", `隐藏 ${hiddenRows} 行 / ${hiddenCols} 列`],
        );
      }
      if (after.autoFilterRef != null) {
        entries.push(["filter", `筛选区 ${after.autoFilterRef || "清除"}`]);
      } else if (before.autoFilterRef != null) {
        entries.push(["filter", "筛选已清除"]);
      }
      const beforeCharts = layoutCount(before.charts);
      const afterCharts = layoutCount(after.charts);
      if (afterCharts > 0) {
        entries.push(["chart", `图表 ×${afterCharts}`]);
      } else if (beforeCharts > 0) {
        entries.push(["chart", `图表 −${beforeCharts}`]);
      }
      const beforeCf = layoutCount(before.conditionalFormats);
      const afterCf = layoutCount(after.conditionalFormats);
      if (afterCf > 0) {
        entries.push(["conditionalFormat", `条件格式 ×${afterCf}`]);
      } else if (beforeCf > 0) {
        entries.push(["conditionalFormat", `条件格式 −${beforeCf}`]);
      }
      const beforeDv = layoutCount(before.dataValidations);
      const afterDv = layoutCount(after.dataValidations);
      if (afterDv > 0) {
        entries.push(["dataValidation", `数据验证 ×${afterDv}`]);
      } else if (beforeDv > 0) {
        entries.push(["dataValidation", `数据验证 −${beforeDv}`]);
      }
      if (after.pageSetup != null) {
        entries.push(["pageSetup", "页面设置"]);
      }
      if (after.tabColor != null) {
        entries.push(["tabColor", "标签颜色"]);
      }
      for (const [entryKind, label] of entries) {
        items.push({ kind: entryKind, label, sheetId });
      }
      for (const [entryKind] of entries) {
        if (entryKind === "colWidths" || entryKind === "rowHeights" || entryKind === "hidden") {
          addTag("布局");
        } else if (entryKind === "freeze") addTag("冻结");
        else if (entryKind === "filter") addTag("筛选");
        else if (entryKind === "chart") addTag("图表");
        else if (entryKind === "conditionalFormat") addTag("条件格式");
        else if (entryKind === "dataValidation") addTag("数据验证");
        else if (entryKind === "pageSetup") addTag("页面设置");
        else if (entryKind === "tabColor") addTag("标签色");
      }
      continue;
    }
    if (kind === "structureCheckpoint") {
      hasStructuralOrLayout = true;
      items.push({
        kind: "structure",
        label: `结构变更${op.summary ? `：${op.summary}` : ""}`,
        sheetId: op.sheetId ?? "",
      });
      addTag("结构变更");
    }
  }

  if (cellCount === 0 && styleCellCount === 0 && source.patches) {
    for (const patch of source.patches) {
      pushSheet(patch.sheetId);
      if (patch.op === "set_style") styleCellCount += 1;
      else cellCount += 1;
    }
  }
  if (cellCount > 0) {
    items.unshift({ kind: "cells", label: `单元格 ×${cellCount}`, sheetId: sheetIds[0] ?? "" });
  }
  if (styleCellCount > 0) {
    items.unshift({
      kind: "styles",
      label: `样式 ×${styleCellCount}`,
      sheetId: sheetIds[0] ?? "",
    });
  }
  for (const sheetId of source.touchedSheets ?? []) pushSheet(sheetId);

  const tags: string[] = [];
  if (cellCount + styleCellCount > 0) tags.push(`数据 ${cellCount + styleCellCount} 格`);
  for (const tag of tagSet) tags.push(tag);

  return {
    tags,
    items,
    sheetIds,
    cellCount,
    styleCellCount,
    hasStructuralOrLayout,
  };
}
