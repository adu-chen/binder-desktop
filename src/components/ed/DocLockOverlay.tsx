import { useRef, useState } from "react";
import { useFocusTrap } from "../ui/focusTrap";
import { verifyDocPassword } from "./docEncryption";

/**
 * @GOV
 * codes:    BR-ED-DATA-012-EFFECT-ED-ED-EDIT-319
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-012
 * term_ref: TERM-ED-014
 * boundary: in=PasswordHashAndUnlockCallback | out=LocalAccessLockModalAndUnlockEvent | does_not=modify_ooxml_disk_file
 */
/** 本地访问锁遮罩弹窗（从 Editor.tsx 拆出，P2-4 模块化）。 */
export function DocLockOverlay({
  passwordHash,
  onUnlocked,
}: {
  passwordHash: string;
  onUnlocked: () => void;
}) {
  const [unlockInput, setUnlockInput] = useState("");
  const [unlockError, setUnlockError] = useState<string | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  useFocusTrap(cardRef, true);

  const attemptUnlock = () => {
    void verifyDocPassword(unlockInput, passwordHash).then((ok) => {
      if (ok) {
        setUnlockInput("");
        setUnlockError(null);
        onUnlocked();
      } else {
        setUnlockError("密码错误，请重试");
      }
    });
  };

  return (
    <div className="ed-doc-lock-overlay" role="dialog" aria-modal="true" aria-label="文档已本地锁定">
      <div className="ed-doc-lock-card" ref={cardRef} tabIndex={-1}>
        <div className="ed-doc-lock-title">本地访问锁已启用</div>
        <div className="ed-doc-lock-sub">
          请输入本地解锁密码以继续编辑（仅保护当前客户端视图，非 OOXML 标准文件加密）
        </div>
        <input
          type="password"
          autoFocus
          className="ed-note-filter-input"
          aria-label="输入解锁密码"
          placeholder="请输入文档密码"
          value={unlockInput}
          onChange={(e) => {
            setUnlockInput(e.target.value);
            setUnlockError(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") attemptUnlock();
          }}
        />
        {unlockError && <div className="ed-doc-lock-err">{unlockError}</div>}
        <button type="button" className="ed-styles-edit-btn is-primary" onClick={attemptUnlock}>
          解锁文档
        </button>
      </div>
    </div>
  );
}
