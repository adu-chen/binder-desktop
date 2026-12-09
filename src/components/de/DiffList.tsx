import { useState } from "react";
import { useDeStore, type DiffView } from "../../store/deStore";
import { DiffCard } from "./DiffCard";

/**
 * 对话区 diff 卡列表（A-SYS-C-T-02 §3 · PI-FE-07）。
 * 渲染当前回合产出的 DiffCard（TERM-DE-003）；与编辑器 GreenReview 同源同步。
 * M8：多卡/多批次连续渲染时提供聚合状态摘要与折叠/展开控制。
 */
/**
 * @GOV
 * codes:    BR-DE-DATA-001-RB-DE-DE-DIFF-011
 * type:     RB
 * chain:    DE-DIFF
 * rules:    BR-DE-DATA-001
 * boundary: in=DiffListProps | out=DiffListSurface | does_not=own_db_truth
 */
export function DiffList({ diffs: scopedDiffs, label = "AI 修改建议" }: { diffs?: DiffView[]; label?: string }) {
  const { diffs } = useDeStore();
  const [collapsed, setCollapsed] = useState(false);
  const visible = scopedDiffs ?? diffs;
  if (visible.length === 0) return null;

  const isMulti = visible.length > 1;
  const batchCount = new Set(
    visible.map((d) => d.proposalBatch?.id).filter((id): id is string => Boolean(id)),
  ).size;
  const pendingCount = visible.filter((d) => d.state === "pending").length;
  const acceptedCount = visible.filter((d) => d.state === "accepted").length;
  const rejectedCount = visible.filter((d) => d.state === "rejected").length;
  const expiredCount = visible.filter((d) => d.state === "expired").length;

  const summaryParts: string[] = [];
  if (batchCount > 1) summaryParts.push(`${batchCount} 批`);
  if (pendingCount > 0) summaryParts.push(`${pendingCount} 待裁决`);
  if (acceptedCount > 0) summaryParts.push(`${acceptedCount} 已接受`);
  if (rejectedCount > 0) summaryParts.push(`${rejectedCount} 已拒绝`);
  if (expiredCount > 0) summaryParts.push(`${expiredCount} 已过期`);

  return (
    <div className="difflist">
      <div className="difflist-header" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
        <span className="label">
          {label} · {visible.length}
          {isMulti && summaryParts.length > 0 ? `（${summaryParts.join(" · ")}）` : ""}
        </span>
        {isMulti && (
          <button
            type="button"
            className="ghost difflist-toggle"
            aria-expanded={!collapsed}
            onClick={() => setCollapsed((prev) => !prev)}
          >
            {collapsed ? `展开 (${visible.length})` : "收起"}
          </button>
        )}
      </div>
      {!collapsed && visible.map((d) => (
        <DiffCard key={d.diffId} diff={d} />
      ))}
    </div>
  );
}
