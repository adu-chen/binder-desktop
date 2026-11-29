import { useEffect, useState } from "react";
import type { Editor } from "@tiptap/core";
import { checkDocxQuality, type DocQualityIssue, type DocQualityReport } from "../../services/docService";

export interface QualityCheckPanelProps {
  relPath: string;
  editor: Editor | null;
  onClose: () => void;
}

const SEVERITY_LABELS: Record<DocQualityIssue["severity"], string> = {
  error: "错误",
  warning: "警告",
  info: "建议",
};

function jumpToIssueBlock(editor: Editor | null, issue: DocQualityIssue): void {
  if (!editor?.state?.doc) return;
  let targetPos = -1;
  editor.state.doc.descendants((node, pos) => {
    if (targetPos !== -1) return false;
    if (issue.blockId && node.attrs?.blockId === issue.blockId) {
      targetPos = pos + 1;
      return false;
    }
    if (issue.docxIndex !== undefined && String(node.attrs?.docxIndex) === String(issue.docxIndex)) {
      targetPos = pos + 1;
      return false;
    }
    return true;
  });
  if (targetPos !== -1) {
    try {
      editor.chain().focus().setTextSelection(targetPos).scrollIntoView().run();
    } catch {
      // 忽略原子节点定位异常
    }
  }
}

/**
 * @GOV
 * codes: BR-DOC-DATA-002-EFFECT-ED-ED-EDIT-113, BR-ED-DATA-003-EFFECT-ED-ED-EDIT-113
 * type: EFFECT
 * chain: ED-EDIT
 * rules: BR-DOC-DATA-002, BR-ED-DATA-003
 * boundary: in=relPathAndTiptapEditor | out=qualityCheckReportAndBlockJumpAction | does_not=mutate_document_or_write_disk
 */
export function QualityCheckPanel({ relPath, editor, onClose }: QualityCheckPanelProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<DocQualityReport | null>(null);

  const runCheck = async () => {
    setLoading(true);
    setError(null);
    try {
      const html = editor ? editor.getHTML() : undefined;
      const res = await checkDocxQuality(relPath, html);
      setReport(res.report);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void runCheck();
  }, [relPath]);

  return (
    <div
      className="ed-qc-panel ed-rb-panel-strip"
      role="region"
      aria-label="文档写作质量自检面板"
      data-testid="ed-qc-panel"
    >
      <div className="ed-rb-group">
        <div className="ed-rb-group-body">
          <div className="ed-qc-status-col">
            <strong className="ed-comments-count">
              文档质检（8 项写作规范）
              {report ? ` · ${report.totalIssues === 0 ? "全部通过" : `发现 ${report.totalIssues} 项`}` : ""}
            </strong>
            <button type="button" className="ed-notes-btn" onClick={() => { void runCheck(); }} disabled={loading}>
              {loading ? "检查中…" : "重新检查"}
            </button>
          </div>
        </div>
        <div className="ed-rb-group-label">质检概要</div>
      </div>

      <div className="ed-rb-group ed-rb-panel-grow">
        <div className="ed-rb-group-body">
          <div className="ed-notes-list">
            {error && <div className="ed-notes-empty" role="alert">质检失败：{error}</div>}
            {!loading && !error && report && report.issues.length === 0 && (
              <div className="ed-notes-empty">未发现标题跳级、空标题、残留占位符、断链或空表格问题。</div>
            )}
            {!loading && !error && report && report.issues.length > 0 && report.issues.map((issue, idx) => (
              <button
                key={`${issue.ruleId}-${idx}`}
                type="button"
                className={`ed-qc-item is-${issue.severity}`}
                onClick={() => jumpToIssueBlock(editor, issue)}
                title={issue.suggestedAction ?? "点击定位至对应段落"}
              >
                <span className="ed-qc-sev">{SEVERITY_LABELS[issue.severity]}</span>
                <span className="ed-qc-rule">{issue.ruleId}</span>
                <span className="ed-qc-msg">{issue.message}</span>
              </button>
            ))}
          </div>
        </div>
        <div className="ed-rb-group-label">检查结果</div>
      </div>

      <div className="ed-rb-group">
        <div className="ed-rb-group-body">
          <button type="button" className="ed-notes-close" onClick={onClose} aria-label="关闭质检面板">
            关闭
          </button>
        </div>
        <div className="ed-rb-group-label">关闭</div>
      </div>
    </div>
  );
}
