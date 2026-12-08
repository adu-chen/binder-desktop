/**
 * PPTX · AI 生成大纲弹窗。
 *
 * 两种方式都只是提示词编辑器（thin prompt composer）：
 *  - AI 模式：把主题/页数/风格交给 AG 回合；
 *  - Markdown 模式：把用户粘贴的大纲原样交给 AG 回合。
 * 两者都由 AG 经 `pptx_edit`（Rust `doc.pptx_agent_submit_batch` / `finalize_turn`）
 * 产出 DE PendingDiff，页面在审阅卡上逐条接受/拒绝；弹窗自身不再直接提交任何 PptxOp。
 */

import { useState } from "react";
import { parseOutlineMarkdown } from "./outlineMarkdown";
import { THEME_PRESETS } from "./PptxRibbon";

export type OutlineInsertPosition = "after-current" | "end";

export interface OutlineAiRequest {
  topic: string;
  pages: number;
  position: OutlineInsertPosition;
  themeId: string | null;
}

interface Props {
  busy?: boolean;
  status?: string | null;
  error?: string | null;
  initialPages?: number;
  onClose: () => void;
  onSubmitAi: (request: OutlineAiRequest) => void;
  onSubmitMarkdown: (markdown: string, position: OutlineInsertPosition) => void;
}

const SAMPLE = "# 封面\n\n# 项目背景\n- 本地优先\n- 改动先成为提案\n\n# 路线图\n- 第一阶段";

export function PptxAiOutlineDialog({
  busy = false,
  status = null,
  error = null,
  initialPages = 5,
  onClose,
  onSubmitAi,
  onSubmitMarkdown,
}: Props) {
  const [mode, setMode] = useState<"ai" | "markdown">("ai");
  const [topic, setTopic] = useState("");
  const [pages, setPages] = useState(Math.min(20, Math.max(1, initialPages)));
  const [position, setPosition] = useState<OutlineInsertPosition>("after-current");
  const [themeId, setThemeId] = useState<string>("");
  const [markdown, setMarkdown] = useState(SAMPLE);

  const draftPages = parseOutlineMarkdown(markdown);

  return (
    <div
      role="dialog"
      aria-label="AI 生成大纲"
      data-testid="pptx-ai-outline-dialog"
      className="pptx-ai-i0"
      onKeyDown={(ev) => {
        if (ev.key === "Escape") {
          ev.preventDefault();
          onClose();
        }
      }}
    >
      <div className="pptx-ai-i1" >
        <span className="pptx-ai-i2" >✦ AI 生成大纲</span>
        <button type="button" className="ed-tb-btn" data-testid="pptx-ai-outline-close" onClick={onClose}>
          关闭
        </button>
      </div>

      <div role="tablist" aria-label="生成方式" className="pptx-ai-i3" >
        <button
          type="button"
          role="tab"
          aria-selected={mode === "ai"}
          className={`ed-tb-btn${mode === "ai" ? " active" : ""}`}
          data-testid="pptx-ai-outline-tab-ai"
          onClick={() => setMode("ai")}
        >
          AI 生成
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "markdown"}
          className={`ed-tb-btn${mode === "markdown" ? " active" : ""}`}
          data-testid="pptx-ai-outline-tab-markdown"
          onClick={() => setMode("markdown")}
        >
          粘贴大纲
        </button>
      </div>

      <p
        data-testid="pptx-ai-outline-review-hint"
        className="pptx-ai-i4"
      >
        两种方式都只发起 AG 回合：页面经 pptx_edit 汇总为审阅卡，可在画布上接受或拒绝，
        弹窗不会直接写入文稿。
      </p>

      {mode === "ai" ? (
        <>
          <label className="pptx-ai-i5" >
            <span>主题 / 需求</span>
            <textarea
              data-testid="pptx-ai-outline-topic"
              aria-label="大纲主题"
              rows={3}
              value={topic}
              disabled={busy}
              onChange={(ev) => setTopic(ev.target.value)}
              placeholder="例如：一次 10 分钟的季度复盘，面向管理层，强调结论与下一步"
              className="pptx-ai-i6"
            />
          </label>
          <div className="pptx-ai-i7" >
            <label className="pptx-ai-i8" >
              目标页数
              <input
                type="number"
                data-testid="pptx-ai-outline-pages"
                aria-label="目标页数"
                min={1}
                max={20}
                value={pages}
                disabled={busy}
                onChange={(ev) => {
                  const next = Number(ev.target.value);
                  if (Number.isFinite(next)) setPages(Math.min(20, Math.max(1, Math.round(next))));
                }}
                className="pptx-ai-i9"
              />
            </label>
            <label className="pptx-ai-i10" >
              插入位置
              <select
                data-testid="pptx-ai-outline-position"
                aria-label="插入位置"
                value={position}
                disabled={busy}
                onChange={(ev) => setPosition(ev.target.value as OutlineInsertPosition)}
                className="pptx-ai-i11"
              >
                <option value="after-current">当前页之后</option>
                <option value="end">文稿末尾</option>
              </select>
            </label>
            <label className="pptx-ai-i12" >
              风格
              <select
                data-testid="pptx-ai-outline-theme"
                aria-label="统一风格"
                value={themeId}
                disabled={busy}
                onChange={(ev) => setThemeId(ev.target.value)}
                className="pptx-ai-i13"
              >
                <option value="">不指定</option>
                {THEME_PRESETS.map((theme) => (
                  <option key={theme.id} value={theme.id}>
                    {theme.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="pptx-ai-i14" >
            <button
              type="button"
              className="ed-tb-btn"
              data-testid="pptx-ai-outline-submit-ai"
              disabled={busy || topic.trim().length === 0}
              onClick={() =>
                onSubmitAi({
                  topic: topic.trim(),
                  pages,
                  position,
                  themeId: themeId || null,
                })
              }
            >
              {busy ? "提交中…" : "交给 AG 生成"}
            </button>
            <span role="status" data-testid="pptx-ai-outline-status" style={{ fontSize: "10px", color: error ? "var(--accent-text)" : "var(--ink-4)" }}>
              {error ?? status ?? "AG 只会产出审阅卡，不直接写盘"}
            </span>
          </div>
        </>
      ) : (
        <>
          <textarea
            data-testid="pptx-ai-outline-markdown"
            aria-label="Markdown 大纲"
            rows={10}
            value={markdown}
            disabled={busy}
            onChange={(ev) => setMarkdown(ev.target.value)}
            className="pptx-ai-i15"
          />
          <div className="pptx-ai-i16" >
            <button
              type="button"
              className="ed-tb-btn"
              data-testid="pptx-ai-outline-submit-markdown"
              disabled={busy || draftPages.length === 0}
              onClick={() => onSubmitMarkdown(markdown, position)}
            >
              {busy ? "提交中…" : `提交 ${draftPages.length} 页给 AG`}
            </button>
            <label className="pptx-ai-i17" >
              插入位置
              <select
                data-testid="pptx-ai-outline-markdown-position"
                aria-label="Markdown 插入位置"
                value={position}
                disabled={busy}
                onChange={(ev) => setPosition(ev.target.value as OutlineInsertPosition)}
                className="pptx-ai-i18"
              >
                <option value="after-current">当前页之后</option>
                <option value="end">文稿末尾</option>
              </select>
            </label>
            <span style={{ fontSize: "10px", color: error ? "var(--accent-text)" : "var(--ink-4)" }}>
              {error ?? `已解析 ${draftPages.length} 页（# 标题 / - 要点），提交后以审阅卡返回`}
            </span>
          </div>
        </>
      )}
    </div>
  );
}
