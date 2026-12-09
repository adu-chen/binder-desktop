import { memo } from "react";
import type { DeliverableItemView, DeliverablesManifestView } from "../../store/agStore";
import { tabsStore } from "../../store/tabsStore";
import { openDocument } from "../../services/edService";
import { useAgentWindowMode } from "./AgentSessionContext";
import { dispatchFloatAction } from "../../services/agentFloatBridge";

const KIND_LABELS: Record<string, string> = {
  document: "文档",
  spreadsheet: "表格",
  presentation: "演示",
  image: "图片",
  report: "报告",
  outline: "大纲",
  notes: "笔记",
  data: "数据",
  code: "代码",
};

const SOURCE_LABELS: Record<string, string> = {
  active_editor: "已打开",
  disk: "已落盘",
  missing: "缺失",
};

function formatFileSize(bytes?: number | null): string | null {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes < 0) return null;
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** 解析后端 `present_deliverables` 返回的真值核验 JSON 载荷；非标准结构返回 null。 */
/**
 * @GOV
 * codes:    UTIL-AG-AG-TURN-025
 * type:     UTIL
 * chain:    AG-TURN
 * rules:    []
 * boundary: in=DeliverablesPayload | out=ParsedDeliverables | does_not=own_decision
 */
export function parseDeliverablesResult(raw: string): DeliverablesManifestView | null {
  if (!raw || !raw.trim().startsWith("{")) return null;
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (parsed.source !== "present_deliverables" || !Array.isArray(parsed.deliverables)) {
      return null;
    }
    const items = parsed.deliverables
      .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === "object"))
      .map((entry) => ({
        relPath: typeof entry.rel_path === "string" ? entry.rel_path : String(entry.path ?? ""),
        kind: typeof entry.kind === "string" && entry.kind.trim() ? entry.kind.trim() : "document",
        description: typeof entry.description === "string" && entry.description.trim()
          ? entry.description.trim()
          : undefined,
        declaredStatus: typeof entry.declared_status === "string" ? entry.declared_status : "ready",
        exists: Boolean(entry.exists),
        source: (entry.source === "active_editor" || entry.source === "disk"
          ? entry.source
          : "missing") as DeliverableItemView["source"],
        sizeBytes: typeof entry.size_bytes === "number" ? entry.size_bytes : undefined,
      }))
      .filter((item) => item.relPath.length > 0);
    if (items.length === 0) return null;
    const verifiedCount = typeof parsed.verified_count === "number"
      ? parsed.verified_count
      : items.filter((item) => item.exists).length;
    const totalDeclared = typeof parsed.total_declared === "number"
      ? parsed.total_declared
      : items.length;
    const missingCount = typeof parsed.missing_count === "number"
      ? parsed.missing_count
      : Math.max(0, totalDeclared - verifiedCount);
    return {
      title: typeof parsed.title === "string" && parsed.title.trim() ? parsed.title.trim() : "交付清单",
      summary: typeof parsed.summary === "string" ? parsed.summary.trim() : "",
      totalDeclared,
      verifiedCount,
      missingCount,
      allVerified: typeof parsed.all_verified === "boolean" ? parsed.all_verified : missingCount === 0,
      deliverables: items,
    };
  } catch {
    return null;
  }
}

export const DeliverablesCard = memo(function DeliverablesCard({
  manifest,
  onOpenFile,
}: {
  manifest: DeliverablesManifestView;
  onOpenFile?: (relPath: string) => void;
}) {
  const isFloating = useAgentWindowMode() === "floating";
  const handleOpen = (relPath: string) => {
    if (onOpenFile) {
      onOpenFile(relPath);
      return;
    }
    if (isFloating) {
      void dispatchFloatAction({ type: "openDocument", relPath }).catch((error) => {
        console.error("[ag-deliverables] float openDocument failed", relPath, error);
      });
      return;
    }
    tabsStore.openDoc(relPath);
    void openDocument(relPath).catch((error) => {
      console.error("[ag-deliverables] openDocument failed", relPath, error);
    });
  };

  return (
    <section className="deliverables-card" aria-label={`交付清单：${manifest.title}`}>
      <header className="deliverables-head">
        <span className="deliverables-title">{manifest.title}</span>
        <span
          className={`deliverables-badge ${manifest.allVerified ? "is-verified" : "is-missing"}`}
        >
          {manifest.allVerified
            ? `已核验 ${manifest.verifiedCount}/${manifest.totalDeclared}`
            : `缺失 ${manifest.missingCount}/${manifest.totalDeclared}`}
        </span>
      </header>
      {manifest.summary && <p className="deliverables-summary">{manifest.summary}</p>}
      <ul className="deliverables-list">
        {manifest.deliverables.map((item) => {
          const kindLabel = KIND_LABELS[item.kind.toLowerCase()] ?? item.kind;
          const sourceLabel = SOURCE_LABELS[item.source] ?? item.source;
          const sizeLabel = formatFileSize(item.sizeBytes);
          return (
            <li
              key={item.relPath}
              className={`deliverables-item ${item.exists ? "is-exists" : "is-missing"}`}
            >
              <div className="deliverables-item-main">
                <span className="deliverables-kind">{kindLabel}</span>
                {item.exists ? (
                  <button
                    type="button"
                    className="deliverables-path-btn"
                    title={`打开 ${item.relPath}`}
                    onClick={() => handleOpen(item.relPath)}
                  >
                    {item.relPath}
                  </button>
                ) : (
                  <span className="deliverables-path-missing">{item.relPath}</span>
                )}
                <span className={`deliverables-status is-${item.source}`}>{sourceLabel}</span>
                {sizeLabel && <span className="deliverables-size">{sizeLabel}</span>}
              </div>
              {item.description && (
                <p className="deliverables-item-desc">{item.description}</p>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
});
