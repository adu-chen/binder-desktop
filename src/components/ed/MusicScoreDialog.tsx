import { useEffect, useRef, useState } from "react";
import { useFocusTrap } from "../ui/focusTrap";
import {
  ABC_SCORE_TEMPLATES,
  renderVisualAssetToDataUrl,
  type RenderableVisualKind,
} from "../../services/edVisualRender";
import type { VisualDiagramSpec } from "./VisualDiagramDialog";

export const DEFAULT_MUSIC_SCORE_SPEC: VisualDiagramSpec = {
  kind: "abc",
  spec: ABC_SCORE_TEMPLATES[0].spec,
  alt: ABC_SCORE_TEMPLATES[0].alt,
};

const METER_OPTIONS = ["4/4", "3/4", "2/4", "6/8", "3/8"] as const;
const KEY_OPTIONS = ["C", "G", "D", "A", "F", "Bb", "Am", "Em", "Dm"] as const;

const QUICK_SNIPPETS: ReadonlyArray<{ label: string; insert: string; title: string }> = [
  { label: "C", insert: "C ", title: "中央 C（Do）" },
  { label: "D", insert: "D ", title: "D（Re）" },
  { label: "E", insert: "E ", title: "E（Mi）" },
  { label: "F", insert: "F ", title: "F（Fa）" },
  { label: "G", insert: "G ", title: "G（Sol）" },
  { label: "A", insert: "A ", title: "A（La）" },
  { label: "B", insert: "B ", title: "B（Si）" },
  { label: "c'", insert: "c ", title: "高八度 C" },
  { label: "G,", insert: "G, ", title: "低八度 G" },
  { label: "二分(2)", insert: "2", title: "延长为二分音符" },
  { label: "八分(/2)", insert: "/", title: "缩短为八分音符" },
  { label: "休止 z", insert: "z ", title: "四分休止符" },
  { label: "小节 |", insert: "| ", title: "小节线" },
  { label: "反复 |: :|", insert: "|:  :| ", title: "反复记号" },
  { label: "和弦 \"C\"", insert: '"C"', title: "插入和弦标记" },
  { label: "歌词行 w:", insert: "\nw:", title: "在旋律下方添加对齐歌词" },
];

function replaceAbcHeader(spec: string, key: "M" | "K", value: string): string {
  const re = new RegExp(`^${key}:.*$`, "m");
  if (re.test(spec)) {
    return spec.replace(re, `${key}:${value}`);
  }
  return `${key}:${value}\n${spec}`;
}

function readAbcHeader(spec: string, key: "M" | "K", fallback: string): string {
  const m = new RegExp(`^${key}:\\s*([^\\s%]+)`, "m").exec(spec);
  return m?.[1] ?? fallback;
}

export interface MusicScoreDialogProps {
  open: boolean;
  onClose: () => void;
  initialSpec?: VisualDiagramSpec | null;
  onSubmit: (result: {
    kind: RenderableVisualKind;
    spec: string;
    alt: string;
    dataUrl: string;
    width: number;
    height: number;
  }) => void | Promise<void>;
}

/** 独立乐谱编辑器弹窗（基于 abcjs：模板快选、乐理快捷条、实时五线谱渲染、移调、本地试听与高清落盘 DOCX）。 */
/**
 * @GOV
 * codes:    BR-ED-DATA-003-RB-ED-ED-EDIT-394
 * type:     RB
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003
 * boundary: in=MusicScoreDialogProps | out=MusicScoreDialogSurface | does_not=own_db_truth
 */
export function MusicScoreDialog({ open, onClose, initialSpec, onSubmit }: MusicScoreDialogProps) {
  const [spec, setSpec] = useState(DEFAULT_MUSIC_SCORE_SPEC.spec);
  const [alt, setAlt] = useState(DEFAULT_MUSIC_SCORE_SPEC.alt);
  const [transpose, setTranspose] = useState(0);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewSize, setPreviewSize] = useState<{ width: number; height: number }>({ width: 580, height: 220 });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [playNote, setPlayNote] = useState<string | null>(null);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const synthRef = useRef<{ stop: () => void } | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  useFocusTrap(panelRef, open);

  const stopPlayback = () => {
    try {
      synthRef.current?.stop();
    } catch {
      // ignore synth cleanup errors
    }
    synthRef.current = null;
    setPlaying(false);
  };

  useEffect(() => {
    if (!open) {
      stopPlayback();
      return;
    }
    const src = initialSpec?.kind === "abc" ? initialSpec : DEFAULT_MUSIC_SCORE_SPEC;
    setSpec(src.spec);
    setAlt(src.alt || "五线谱");
    setTranspose(0);
    setError(null);
    setPlayNote(null);
  }, [open, initialSpec]);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      void renderVisualAssetToDataUrl("abc", spec, {
        width: 580,
        visualTranspose: transpose || undefined,
      }).then((res) => {
        if (cancelled) return;
        if (res.ok) {
          setPreviewUrl(res.dataUrl);
          setPreviewSize({ width: res.width, height: res.height });
          setError(null);
        } else {
          setPreviewUrl(null);
          setError("乐谱语法有误或无法渲染，请检查 ABC 乐谱内容");
        }
      });
    }, 160);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, spec, transpose]);

  useEffect(() => () => stopPlayback(), []);

  if (!open) return null;

  const currentMeter = readAbcHeader(spec, "M", "4/4");
  const currentKey = readAbcHeader(spec, "K", "C");

  const insertSnippet = (snippet: string) => {
    const el = textareaRef.current;
    if (!el) {
      setSpec((prev) => `${prev}${snippet}`);
      return;
    }
    const start = el.selectionStart ?? spec.length;
    const end = el.selectionEnd ?? spec.length;
    const next = spec.slice(0, start) + snippet + spec.slice(end);
    setSpec(next);
    window.requestAnimationFrame(() => {
      el.focus();
      const pos = start + snippet.length;
      el.setSelectionRange(pos, pos);
    });
  };

  const togglePlay = async () => {
    if (playing) {
      stopPlayback();
      return;
    }
    setPlayNote(null);
    try {
      const abcjs = await import("abcjs");
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx || !abcjs.synth?.CreateSynth) {
        setPlayNote("当前环境不支持 Web Audio 试听");
        return;
      }
      const audioContext = new AudioCtx();
      await audioContext.resume();
      const hidden = document.createElement("div");
      const visualObjs = abcjs.renderAbc(hidden, spec, {
        ...(transpose ? { visualTranspose: transpose } : {}),
      });
      if (!visualObjs?.[0]) {
        setPlayNote("无可播放音符");
        return;
      }
      const synth = new abcjs.synth.CreateSynth();
      await synth.init({
        audioContext,
        visualObj: visualObjs[0],
        options: { midiTranspose: transpose },
      });
      await synth.prime();
      synthRef.current = synth;
      setPlaying(true);
      synth.start();
    } catch {
      setPlaying(false);
      setPlayNote("试听初始化失败（可正常插入高清乐谱）");
    }
  };

  const handleConfirm = async () => {
    if (busy) return;
    stopPlayback();
    setBusy(true);
    try {
      const res = await renderVisualAssetToDataUrl("abc", spec, {
        width: 580,
        visualTranspose: transpose || undefined,
      });
      if (!res.ok) {
        setError("乐谱渲染失败，请检查语法");
        return;
      }
      await onSubmit({
        kind: "abc",
        spec: spec.trim(),
        alt: alt.trim() || "五线谱",
        dataUrl: res.dataUrl,
        width: res.width,
        height: res.height,
      });
      onClose();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="ed-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="编辑五线谱乐谱"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="ed-modal-card ed-music-modal" ref={panelRef} tabIndex={-1}>
        <div className="ed-modal-header">
          <span className="ed-modal-title">五线谱乐谱编辑器</span>
          <button type="button" className="ed-modal-close" aria-label="关闭" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="ed-music-bar">
          <span className="ed-music-bar-label">模板</span>
          {ABC_SCORE_TEMPLATES.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              className="ed-hf-chip"
              title={tpl.desc}
              onClick={() => {
                stopPlayback();
                setSpec(tpl.spec);
                setAlt(tpl.alt);
                setTranspose(0);
              }}
            >
              {tpl.label}
            </button>
          ))}
        </div>

        <div className="ed-music-bar">
          <label className="ed-music-ctrl">
            <span>拍号</span>
            <select
              className="ed-hf-rich-select ed-hf-rich-select-sm"
              aria-label="乐谱拍号"
              value={METER_OPTIONS.includes(currentMeter as (typeof METER_OPTIONS)[number]) ? currentMeter : "4/4"}
              onChange={(e) => setSpec((prev) => replaceAbcHeader(prev, "M", e.target.value))}
            >
              {METER_OPTIONS.map((m) => (
                <option key={m} value={m}>{m}</option>
              ))}
            </select>
          </label>
          <label className="ed-music-ctrl">
            <span>调号</span>
            <select
              className="ed-hf-rich-select ed-hf-rich-select-sm"
              aria-label="乐谱调号"
              value={KEY_OPTIONS.includes(currentKey as (typeof KEY_OPTIONS)[number]) ? currentKey : "C"}
              onChange={(e) => setSpec((prev) => replaceAbcHeader(prev, "K", e.target.value))}
            >
              {KEY_OPTIONS.map((k) => (
                <option key={k} value={k}>{k}</option>
              ))}
            </select>
          </label>
          <span className="ed-music-bar-label">移调</span>
          <button type="button" className="ed-hf-chip" onClick={() => setTranspose((v) => Math.max(-12, v - 1))}>
            -1 半音
          </button>
          <span className="ed-music-transpose-val">{transpose === 0 ? "原调" : `${transpose > 0 ? "+" : ""}${transpose}`}</span>
          <button type="button" className="ed-hf-chip" onClick={() => setTranspose((v) => Math.min(12, v + 1))}>
            +1 半音
          </button>
          {transpose !== 0 && (
            <button type="button" className="ed-hf-chip" onClick={() => setTranspose(0)}>
              重置
            </button>
          )}
          <span style={{ flex: 1 }} />
          <button
            type="button"
            className={`ed-hf-chip${playing ? " is-active" : ""}`}
            onClick={() => void togglePlay()}
          >
            {playing ? "■ 停止试听" : "▶ 试听旋律"}
          </button>
        </div>

        <div className="ed-music-bar ed-music-snippets" role="group" aria-label="快捷音符与记号">
          {QUICK_SNIPPETS.map((item) => (
            <button
              key={item.label}
              type="button"
              className="ed-rb-pagenum-fmt-chip"
              title={item.title}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => insertSnippet(item.insert)}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="ed-music-body">
          <div className="ed-music-editor-col">
            <label className="ed-music-field-label">
              <span>曲谱名称 / 说明</span>
              <input
                type="text"
                className="ed-rb-input"
                aria-label="乐谱说明"
                value={alt}
                onChange={(e) => setAlt(e.target.value)}
                placeholder="例如：小星星五线谱"
              />
            </label>
            <label className="ed-music-field-label" style={{ flex: 1 }}>
              <span>ABC 乐谱源码（支持多声部、和弦与 w: 歌词）</span>
              <textarea
                ref={textareaRef}
                className="ed-music-textarea"
                aria-label="ABC 乐谱源码"
                spellCheck={false}
                value={spec}
                onChange={(e) => setSpec(e.target.value)}
              />
            </label>
          </div>
          <div className="ed-music-preview-col">
            <div className="ed-music-preview-hd">
              实时五线谱预览（{previewSize.width}×{previewSize.height}px）
            </div>
            <div className="ed-music-preview-box">
              {error ? (
                <div className="ed-rb-menu-state error" role="alert">{error}</div>
              ) : previewUrl ? (
                <img src={previewUrl} alt={alt || "五线谱预览"} className="ed-music-preview-img" />
              ) : (
                <div className="ed-rb-menu-state">正在渲染五线谱…</div>
              )}
            </div>
            {playNote && <div className="ed-rb-menu-state">{playNote}</div>}
          </div>
        </div>

        <div className="ed-modal-footer">
          <button type="button" className="ed-rb-gallery-action" style={{ flex: "0 0 auto" }} onClick={onClose}>
            取消
          </button>
          <button
            type="button"
            className="ed-rb-pill primary"
            disabled={busy || Boolean(error) || !previewUrl}
            onClick={() => void handleConfirm()}
          >
            {busy ? "生成高清乐谱中…" : initialSpec ? "更新乐谱" : "插入乐谱"}
          </button>
        </div>
      </div>
    </div>
  );
}
