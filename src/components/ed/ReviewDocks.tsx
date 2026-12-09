import { useState } from "react";
import type { Editor } from "@tiptap/core";
import { resolveProposalBatchCohort, useDeStore } from "../../store/deStore";
import { useEdStore } from "../../store/edStore";
import { acceptDiff, rejectDiff } from "../../services/deService";
import { locateDiff } from "../../diffCore";
import { hashDocPassword, verifyDocPassword } from "./docEncryption";
import { RibbonBigButton, RibbonGroup, RibbonMedButton, RibbonMenu } from "./EditorToolbar";

/**
 * @GOV
 * codes:    BR-ED-DATA-003-EFFECT-ED-ED-EDIT-313, BR-DE-STATE-001-EFFECT-ED-ED-EDIT-313
 * type:     EFFECT
 * chain:    ED-EDIT, DE-DIFF
 * rules:    BR-ED-DATA-003, BR-DE-STATE-001
 * boundary: in=ActiveEditorCommentsPendingDiffsAndLocalLockInput | out=CommentNavDiffAdjudicationOrLocalLockState | does_not=bypass_de_adjudication_or_write_ooxml_encryption
 */
export function ReviewCommentsDock({
  editor,
  onOpenCommentsPanel,
  onNewComment,
  commentsPanelOpen = false,
  onNavigateComment,
  onDeleteCurrentComment,
}: {
  editor: Editor;
  onOpenCommentsPanel: () => void;
  onNewComment?: () => void;
  commentsPanelOpen?: boolean;
  onNavigateComment?: (dir: "prev" | "next") => void;
  onDeleteCurrentComment?: () => void;
}) {
  const navigateFallback = (dir: "prev" | "next") => {
    if (onNavigateComment) {
      onNavigateComment(dir);
      return;
    }
    const anchors = Array.from(document.querySelectorAll<HTMLElement>(".ProseMirror [data-comment-ids]"));
    if (anchors.length === 0) return;
    const target = dir === "next" ? anchors[0] : anchors[anchors.length - 1];
    target.scrollIntoView({ behavior: "smooth", block: "center" });
    target.click();
  };

  const deleteFallback = () => {
    if (onDeleteCurrentComment) {
      onDeleteCurrentComment();
      return;
    }
    const { from, to } = editor.state.selection;
    const hlType = editor.state.schema.marks.highlight;
    if (hlType && to > from) {
      const tr = editor.state.tr;
      let changed = false;
      editor.state.doc.nodesBetween(from, to, (node, pos) => {
        if (!node.isText) return true;
        const hl = hlType.isInSet(node.marks);
        if (hl?.attrs?.commentIds) {
          tr.removeMark(Math.max(from, pos), Math.min(to, pos + node.nodeSize), hlType);
          changed = true;
        }
        return false;
      });
      if (changed) editor.view.dispatch(tr);
    }
  };

  return (
    <RibbonGroup label="批注">
      <div className="ed-rb-row">
        <RibbonBigButton
          icon="commentNew"
          label="新建批注"
          title="针对当前选区或段落新建批注 (⌥⌘M)"
          onClick={onNewComment ?? onOpenCommentsPanel}
        />
        <div className="ed-rb-stack">
          <div className="ed-rb-row">
            <RibbonMedButton
              icon="pagePrev"
              label="上一条"
              title="跳转到上一条批注"
              onClick={() => navigateFallback("prev")}
            />
            <RibbonMedButton
              icon="pageNext"
              label="下一条"
              title="跳转到下一条批注"
              onClick={() => navigateFallback("next")}
            />
          </div>
          <div className="ed-rb-row">
            <RibbonMedButton
              icon="clear"
              label="删除批注"
              title="删除当前聚焦或选区所在的批注"
              onClick={deleteFallback}
            />
            <RibbonMedButton
              icon="comment"
              label="批注侧栏"
              title={commentsPanelOpen ? "关闭文档批注侧边栏" : "打开文档批注侧边栏"}
              active={commentsPanelOpen}
              onClick={onOpenCommentsPanel}
            />
          </div>
        </div>
      </div>
    </RibbonGroup>
  );
}

/**
 * @GOV
 * codes:    BR-DE-DATA-001-RB-ED-ED-EDIT-395
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-DE-DATA-001
 * boundary: in=ReviewDiffDockProps | out=ReviewDiffDockSurface | does_not=own_db_truth | consumer=BR-DE-DATA-001
 */
export function ReviewDiffDock() {
  const deSnap = useDeStore();
  const openPath = useEdStore().openPath;
  // DIFF-P1-03：响应式读取 openPath，并过滤 readonly / queued / 不完整批次卡；
  // conflict 卡允许导航查看但不得进入批量接受。
  const pendingDiffs = deSnap.diffs.filter((d) => {
    if (d.readonly || d.draftPreviewState === "queued") return false;
    if (openPath && d.relPath && d.relPath !== openPath) return false;
    if (d.state !== "pending" && d.state !== "conflict") return false;
    const cohort = resolveProposalBatchCohort(deSnap.diffs, d);
    return cohort.status !== "waiting" && cohort.status !== "invalid";
  });
  const [cursorIdx, setCursorIdx] = useState(0);
  const [busy, setBusy] = useState(false);

  const safeIdx = pendingDiffs.length > 0 ? cursorIdx % pendingDiffs.length : 0;
  const currentDiff = pendingDiffs[safeIdx] ?? null;

  const focusDiff = (idx: number) => {
    if (pendingDiffs.length === 0) return;
    const nextIdx = ((idx % pendingDiffs.length) + pendingDiffs.length) % pendingDiffs.length;
    setCursorIdx(nextIdx);
    const d = pendingDiffs[nextIdx];
    if (d) {
      void locateDiff(d);
    }
  };

  const handleAcceptOne = async () => {
    if (!currentDiff || currentDiff.state !== "pending" || busy) return;
    setBusy(true);
    try {
      await acceptDiff(currentDiff.diffId);
    } finally {
      setBusy(false);
    }
  };

  const handleRejectOne = async () => {
    if (!currentDiff || busy) return;
    setBusy(true);
    try {
      await rejectDiff(currentDiff.diffId);
    } finally {
      setBusy(false);
    }
  };

  const handleBatch = async (mode: "accept" | "reject") => {
    const targets = pendingDiffs.filter((d) => (mode === "accept" ? d.state === "pending" : true));
    if (targets.length === 0 || busy) return;
    setBusy(true);
    try {
      // DIFF-P1-03：与 deService 一致采用 LIFO 倒序执行，防止触发 ED_DRAFT_ROLLBACK_OUT_OF_ORDER 或复活前序改动
      for (const d of [...targets].reverse()) {
        if (mode === "accept") await acceptDiff(d.diffId);
        else await rejectDiff(d.diffId);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <RibbonGroup label={pendingDiffs.length > 0 ? `Diff 裁决 (${pendingDiffs.length})` : "Diff 裁决"}>
      <div className="ed-rb-row">
        <RibbonBigButton
          icon="check"
          label="接受"
          title={currentDiff ? `接受当前修改（${safeIdx + 1}/${pendingDiffs.length}）` : "当前无待裁决修改"}
          disabled={!currentDiff || busy}
          active={Boolean(currentDiff)}
          onClick={() => { void handleAcceptOne(); }}
        />
        <RibbonBigButton
          icon="close"
          label="拒绝"
          title={currentDiff ? `拒绝当前修改（${safeIdx + 1}/${pendingDiffs.length}）` : "当前无待裁决修改"}
          disabled={!currentDiff || busy}
          onClick={() => { void handleRejectOne(); }}
        />
        <div className="ed-rb-stack">
          <div className="ed-rb-row">
            <RibbonMedButton
              icon="pagePrev"
              label="上一处"
              title="定位到上一处待裁决修改"
              disabled={pendingDiffs.length === 0}
              onClick={() => focusDiff(safeIdx - 1)}
            />
            <RibbonMedButton
              icon="pageNext"
              label="下一处"
              title="定位到下一处待裁决修改"
              disabled={pendingDiffs.length === 0}
              onClick={() => focusDiff(safeIdx + 1)}
            />
          </div>
          <div className="ed-rb-row">
            <RibbonMedButton
              icon="check"
              label="全部接受"
              title="批量接受当前文档所有待裁决修改"
              disabled={pendingDiffs.length === 0 || busy}
              onClick={() => { void handleBatch("accept"); }}
            />
            <RibbonMedButton
              icon="clear"
              label="全部拒绝"
              title="批量拒绝当前文档所有待裁决修改"
              disabled={pendingDiffs.length === 0 || busy}
              onClick={() => { void handleBatch("reject"); }}
            />
          </div>
        </div>
      </div>
    </RibbonGroup>
  );
}

/**
 * @GOV
 * codes:    BR-DE-DATA-001-RB-ED-ED-EDIT-396
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-DE-DATA-001
 * boundary: in=ReviewEncryptMenuProps | out=ReviewEncryptMenuSurface | does_not=own_db_truth | consumer=BR-DE-DATA-001
 */
export function ReviewEncryptMenu({
  passwordHash,
  onSetPasswordHash,
  onLockNow,
}: {
  passwordHash?: string | null;
  onSetPasswordHash: (hash: string | null) => void;
  onLockNow?: () => void;
}) {
  const isEncrypted = Boolean(passwordHash);
  const [pwd, setPwd] = useState("");
  const [confirmPwd, setConfirmPwd] = useState("");
  const [oldPwd, setOldPwd] = useState("");
  const [msg, setMsg] = useState<{ kind: "err" | "ok"; text: string } | null>(null);

  const enableEncryption = async () => {
    if (pwd.length < 4) {
      setMsg({ kind: "err", text: "密码至少需要 4 位字符" });
      return;
    }
    if (pwd !== confirmPwd) {
      setMsg({ kind: "err", text: "两次输入的密码不一致" });
      return;
    }
    const h = await hashDocPassword(pwd);
    onSetPasswordHash(h);
    setPwd("");
    setConfirmPwd("");
    setMsg({ kind: "ok", text: "已启用本地访问锁" });
  };

  const removeEncryption = async () => {
    if (!passwordHash) return;
    const ok = await verifyDocPassword(oldPwd, passwordHash);
    if (!ok) {
      setMsg({ kind: "err", text: "原密码不正确" });
      return;
    }
    onSetPasswordHash(null);
    setOldPwd("");
    setMsg({ kind: "ok", text: "已解除本地访问锁" });
  };

  return (
    <RibbonMenu
      icon={isEncrypted ? "lock" : "unlock"}
      label={isEncrypted ? "已锁定" : "访问锁"}
      title={isEncrypted ? "已启用本地访问锁（仅保护当前客户端视图，点击管理或立即锁定）" : "为当前文档设置本地访问锁（仅保护本机视图，非 OOXML 标准加密）"}
      big
    >
      <div className="ed-note-dock-menu ed-note-settings-menu" onClick={(e) => e.stopPropagation()}>
        <div className="ed-note-dock-sec-title">
          {isEncrypted ? "本地访问锁已启用（仅本机视图）" : "设置本地访问锁（非标准文件加密）"}
        </div>
        {!isEncrypted ? (
          <>
            <input
              type="password"
              className="ed-note-filter-input"
              aria-label="设置文档密码"
              placeholder="输入密码（至少 4 位）"
              value={pwd}
              onChange={(e) => { setPwd(e.target.value); setMsg(null); }}
            />
            <input
              type="password"
              className="ed-note-filter-input"
              aria-label="确认文档密码"
              placeholder="再次确认密码"
              value={confirmPwd}
              onChange={(e) => { setConfirmPwd(e.target.value); setMsg(null); }}
            />
            <div className="ed-styles-edit-footer">
              <button
                type="button"
                className="ed-styles-edit-btn is-primary"
                onClick={() => { void enableEncryption(); }}
              >
                启用密码保护
              </button>
            </div>
          </>
        ) : (
          <>
            <div className="ed-styles-edit-footer" style={{ justifyContent: "flex-start" }}>
              {onLockNow && (
                <button
                  type="button"
                  className="ed-styles-edit-btn is-primary"
                  onClick={(e) => {
                    onLockNow();
                    e.currentTarget.closest("details")?.removeAttribute("open");
                  }}
                >
                  立即锁定文档
                </button>
              )}
            </div>
            <div className="ed-rb-menu-divider" />
            <input
              type="password"
              className="ed-note-filter-input"
              aria-label="输入原密码以取消加密"
              placeholder="输入原密码以取消加密"
              value={oldPwd}
              onChange={(e) => { setOldPwd(e.target.value); setMsg(null); }}
            />
            <div className="ed-styles-edit-footer">
              <button
                type="button"
                className="ed-styles-edit-btn"
                onClick={() => { void removeEncryption(); }}
              >
                取消加密
              </button>
            </div>
          </>
        )}
        {msg && (
          <div style={{ fontSize: 11.5, color: msg.kind === "err" ? "#dc2626" : "#15803d" }}>
            {msg.text}
          </div>
        )}
      </div>
    </RibbonMenu>
  );
}
