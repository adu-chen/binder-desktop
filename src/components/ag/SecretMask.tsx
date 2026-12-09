import { Fragment, memo, useState } from "react";

export interface SecretSpan {
  start: number;
  end: number;
  raw: string;
}

const SECRET_RE = /\b(?:sk-ant-[A-Za-z0-9_-]{16,}|sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{20,}|AKIA[0-9A-Z]{16}|Bearer\s+[A-Za-z0-9._-]{20,})\b/g;

const FAST_HINTS = ["sk-", "ghp_", "gho_", "ghu_", "ghs_", "ghr_", "AIza", "AKIA", "Bearer "];

function mayContainSecret(text: string): boolean {
  if (text.length < 20) return false;
  for (const hint of FAST_HINTS) {
    if (text.includes(hint)) return true;
  }
  return false;
}

/** 线性扫描文本中的常见 API Key / Bearer Token；无命中时零额外数组分配。 */
/**
 * @GOV
 * codes:    UTIL-AG-AG-TURN-027
 * type:     UTIL
 * chain:    AG-TURN
 * rules:    []
 * boundary: in=RawText | out=SecretSpanList | does_not=own_decision
 */
export function scanSecretSpans(text: string): SecretSpan[] {
  if (!mayContainSecret(text)) return [];
  SECRET_RE.lastIndex = 0;
  const spans: SecretSpan[] = [];
  let match: RegExpExecArray | null;
  while ((match = SECRET_RE.exec(text)) !== null) {
    spans.push({
      start: match.index,
      end: match.index + match[0].length,
      raw: match[0],
    });
  }
  return spans;
}

function maskedPreview(raw: string): string {
  if (raw.startsWith("Bearer ")) {
    const token = raw.slice(7);
    return `Bearer ${token.slice(0, 4)}••••${token.slice(-4)}`;
  }
  if (raw.length <= 12) return "••••••••";
  return `${raw.slice(0, 6)}••••${raw.slice(-4)}`;
}

const SecretToken = memo(function SecretToken({ raw }: { raw: string }) {
  // 存储已显露的原文而非 boolean：若 DOM 复用承载了另一段密钥，自动回到打码态。
  const [revealedRaw, setRevealedRaw] = useState<string | null>(null);
  const revealed = revealedRaw === raw;
  return (
    <span className="secret-mask">
      <span className="secret-mask-value">{revealed ? raw : maskedPreview(raw)}</span>
      <button
        type="button"
        className="secret-mask-toggle"
        aria-label={revealed ? "隐藏敏感凭证" : "显示敏感凭证"}
        title={revealed ? "隐藏凭证" : "临时显示凭证"}
        onClick={(event) => {
          event.stopPropagation();
          setRevealedRaw(revealed ? null : raw);
        }}
      >
        {revealed ? "隐藏" : "显示"}
      </button>
    </span>
  );
});

/** 将文本中的敏感凭证自动打码，普通文本零包裹开销。 */
export const SecretMaskedText = memo(function SecretMaskedText({ text }: { text: string }) {
  const spans = scanSecretSpans(text);
  if (spans.length === 0) return <>{text}</>;
  const parts: React.ReactNode[] = [];
  let cursor = 0;
  for (let i = 0; i < spans.length; i += 1) {
    const span = spans[i];
    if (span.start > cursor) {
      parts.push(<Fragment key={`t-${i}`}>{text.slice(cursor, span.start)}</Fragment>);
    }
    parts.push(<SecretToken key={`s-${span.start}`} raw={span.raw} />);
    cursor = span.end;
  }
  if (cursor < text.length) {
    parts.push(<Fragment key="tail">{text.slice(cursor)}</Fragment>);
  }
  return <>{parts}</>;
});
