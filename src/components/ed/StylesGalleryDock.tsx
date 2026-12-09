import { useEffect, useState } from "react";
import type { Editor } from "@tiptap/core";
import {
  BUILTIN_DOCX_STYLES,
  DOCUMENT_THEMES,
  applyStyleUpdateToEditor,
  recordDocxV2StyleOverride,
  type BuiltinStyleId,
  type DocxStylePatch,
  type DocumentThemeId,
} from "../../docxEngine/index";
import { edStore } from "../../store/edStore";
import { RibbonMenu, RibbonMedButton } from "./EditorToolbar";

/**
 * @GOV
 * codes:    BR-ED-DATA-003-EFFECT-ED-ED-EDIT-312, BR-DOC-DATA-002-EFFECT-ED-ED-EDIT-312
 * type:     EFFECT
 * chain:    ED-EDIT
 * rules:    BR-ED-DATA-003, BR-DOC-DATA-002
 * boundary: in=TipTapEditorAndSelectedStyleOrThemePatch | out=AppliedEditorStyleAndV2StyleOverride | does_not=write_disk_directly
 */
export interface StylePreviewEntry {
  color?: string;
  bold?: boolean;
  italic?: boolean;
  fontFamily?: string;
  fontSizePt?: number;
}

export type CustomStylePreviewMap = Partial<Record<BuiltinStyleId, StylePreviewEntry>>;

const BLOCK_TO_STYLE_ID: Record<string, BuiltinStyleId> = {
  p: "Normal",
  pCompact: "Normal",
  title: "Title",
  subtitle: "Subtitle",
  h1: "Heading1",
  h2: "Heading2",
  h3: "Heading3",
  h4: "Heading4",
  quote: "Quote",
};

const EDITABLE_STYLE_IDS: BuiltinStyleId[] = [
  "Normal",
  "Title",
  "Subtitle",
  "Heading1",
  "Heading2",
  "Heading3",
  "Heading4",
  "Quote",
];

const STYLE_FONT_OPTIONS = [
  { value: "DengXian", label: "等线" },
  { value: "SimSun", label: "宋体" },
  { value: "SimHei", label: "黑体" },
  { value: "KaiTi", label: "楷体" },
  { value: "FangSong", label: "仿宋" },
  { value: "Microsoft YaHei", label: "微软雅黑" },
  { value: "Times New Roman", label: "Times New Roman" },
  { value: "Arial", label: "Arial" },
];

const STYLE_SIZE_OPTIONS = [9, 10.5, 12, 13, 14, 15, 16, 18, 20, 22, 24, 28];
const STYLE_LINE_HEIGHT_OPTIONS = [1.15, 1.35, 1.5, 1.75, 2.0];

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-428
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=EditorStyleState | out=BuiltinStyleIdOrNull | does_not=own_decision
 */
export function resolveActiveBuiltinStyleId(currentBlockValue: string): BuiltinStyleId {
  return BLOCK_TO_STYLE_ID[currentBlockValue] ?? "Normal";
}

export function StylesGalleryDock({
  editor,
  currentBlockValue,
  customStylePreview,
  setCustomStylePreview,
  activeThemeId,
  onApplyBlockStylePreset,
  onApplyThemePreset,
  onClearFormatting,
}: {
  editor: Editor;
  currentBlockValue: string;
  customStylePreview: CustomStylePreviewMap;
  setCustomStylePreview: React.Dispatch<React.SetStateAction<CustomStylePreviewMap>>;
  activeThemeId: string;
  onApplyBlockStylePreset: (value: string) => void;
  onApplyThemePreset: (themeId: DocumentThemeId) => void;
  onClearFormatting: () => void;
}) {
  const activeStyleId = resolveActiveBuiltinStyleId(currentBlockValue);
  const [editStyleId, setEditStyleId] = useState<BuiltinStyleId>(activeStyleId);

  useEffect(() => {
    setEditStyleId(activeStyleId);
  }, [activeStyleId]);

  const baseForEdit = BUILTIN_DOCX_STYLES[editStyleId];
  const previewForEdit = customStylePreview[editStyleId];
  const [draftFont, setDraftFont] = useState(previewForEdit?.fontFamily ?? baseForEdit.fontFamily ?? "DengXian");
  const [draftSize, setDraftSize] = useState<number>(previewForEdit?.fontSizePt ?? baseForEdit.fontSizePt ?? 10.5);
  const [draftColor, setDraftColor] = useState(previewForEdit?.color ?? baseForEdit.colorHex ?? "#111827");
  const [draftBold, setDraftBold] = useState(Boolean(previewForEdit?.bold ?? baseForEdit.bold));
  const [draftItalic, setDraftItalic] = useState(Boolean(previewForEdit?.italic ?? baseForEdit.italic));
  const [draftLineHeight, setDraftLineHeight] = useState<number>(baseForEdit.lineHeight ?? 1.5);
  const [draftAlign, setDraftAlign] = useState<"left" | "center" | "right" | "justify">(baseForEdit.align ?? "left");

  useEffect(() => {
    const b = BUILTIN_DOCX_STYLES[editStyleId];
    const p = customStylePreview[editStyleId];
    setDraftFont(p?.fontFamily ?? b.fontFamily ?? "DengXian");
    setDraftSize(p?.fontSizePt ?? b.fontSizePt ?? 10.5);
    setDraftColor(p?.color ?? b.colorHex ?? "#111827");
    setDraftBold(Boolean(p?.bold ?? b.bold));
    setDraftItalic(Boolean(p?.italic ?? b.italic));
    setDraftLineHeight(b.lineHeight ?? 1.5);
    setDraftAlign(b.align ?? "left");
  }, [editStyleId, customStylePreview]);

  const commitStylePatch = (styleId: BuiltinStyleId, patch: DocxStylePatch) => {
    setCustomStylePreview((prev) => ({
      ...prev,
      [styleId]: {
        color: patch.colorHex,
        bold: patch.bold,
        italic: patch.italic,
        fontFamily: patch.fontFamily,
        fontSizePt: patch.fontSizePt,
      },
    }));
    applyStyleUpdateToEditor(editor, styleId, patch);
    const activePath = edStore.getSnapshot().openPath;
    if (activePath) recordDocxV2StyleOverride(activePath, styleId, patch);
  };

  const syncFromCurrentSelection = () => {
    const styleId = resolveActiveBuiltinStyleId(currentBlockValue);
    const baseDef = BUILTIN_DOCX_STYLES[styleId];
    const ts = editor.getAttributes("textStyle") as Record<string, string | undefined>;
    const parsedPt = ts.fontSize ? parseFloat(ts.fontSize) : NaN;
    const mergedDef: DocxStylePatch = {
      ...baseDef,
      ...(ts.fontFamily ? { fontFamily: ts.fontFamily.replace(/['"]/g, "").split(",")[0].trim() } : {}),
      ...(Number.isFinite(parsedPt) && parsedPt > 0 ? { fontSizePt: parsedPt } : {}),
      ...(ts.color ? { colorHex: ts.color } : {}),
      bold: editor.isActive("bold") || Boolean(baseDef.bold),
      italic: editor.isActive("italic") || Boolean(baseDef.italic),
    };
    commitStylePatch(styleId, mergedDef);
  };

  const applyDraftStyle = () => {
    const baseDef = BUILTIN_DOCX_STYLES[editStyleId];
    commitStylePatch(editStyleId, {
      ...baseDef,
      fontFamily: draftFont,
      fontSizePt: draftSize,
      colorHex: draftColor,
      bold: draftBold,
      italic: draftItalic,
      lineHeight: draftLineHeight,
      align: draftAlign,
    });
  };

  const resetDraftStyle = () => {
    const baseDef = BUILTIN_DOCX_STYLES[editStyleId];
    commitStylePatch(editStyleId, { ...baseDef });
  };

  const quickCards: Array<{
    key: string;
    title: string;
    sample: string;
    caption: string;
    styleId?: BuiltinStyleId;
    fontSize: number;
    defaultWeight: number;
    defaultColor: string;
  }> = [
    { key: "p", title: "样式：正文", sample: "正文 Aa", caption: "正文", styleId: "Normal", fontSize: 12, defaultWeight: 400, defaultColor: "#1e293b" },
    { key: "h1", title: "样式：标题 1", sample: "标题 1", caption: "一级", styleId: "Heading1", fontSize: 13.5, defaultWeight: 700, defaultColor: "#0F4761" },
    { key: "h2", title: "样式：标题 2", sample: "标题 2", caption: "二级", styleId: "Heading2", fontSize: 12.5, defaultWeight: 600, defaultColor: "#156082" },
    { key: "h3", title: "样式：标题 3", sample: "标题 3", caption: "三级", styleId: "Heading3", fontSize: 12, defaultWeight: 600, defaultColor: "#334155" },
  ];

  const allGalleryCards: Array<{
    key: string;
    title: string;
    sample: string;
    caption: string;
    styleId?: BuiltinStyleId;
    fontSize: number;
    defaultWeight: number;
    defaultColor: string;
    extraStyle?: React.CSSProperties;
  }> = [
    { key: "p", title: "样式库：正文", sample: "正文 Aa", caption: "Normal", styleId: "Normal", fontSize: 12, defaultWeight: 400, defaultColor: "#1e293b" },
    { key: "pCompact", title: "样式：无间隔正文（1.15 倍行距）", sample: "无间隔", caption: "紧凑正文", fontSize: 11.5, defaultWeight: 400, defaultColor: "#334155" },
    { key: "title", title: "样式：文档标题 (28pt 居中)", sample: "文档标题", caption: "Title", styleId: "Title", fontSize: 15, defaultWeight: 700, defaultColor: "#0f172a" },
    { key: "subtitle", title: "样式：副标题 (15pt 居中)", sample: "副标题", caption: "Subtitle", styleId: "Subtitle", fontSize: 12.5, defaultWeight: 500, defaultColor: "#64748b" },
    { key: "h1", title: "样式库：标题 1", sample: "标题 1", caption: "一级标题", styleId: "Heading1", fontSize: 14, defaultWeight: 700, defaultColor: "#0F4761" },
    { key: "h2", title: "样式库：标题 2", sample: "标题 2", caption: "二级标题", styleId: "Heading2", fontSize: 13, defaultWeight: 600, defaultColor: "#156082" },
    { key: "h3", title: "样式库：标题 3", sample: "标题 3", caption: "三级标题", styleId: "Heading3", fontSize: 12, defaultWeight: 600, defaultColor: "#334155" },
    { key: "h4", title: "样式：标题 4", sample: "标题 4", caption: "四级标题", styleId: "Heading4", fontSize: 11.5, defaultWeight: 600, defaultColor: "#475569" },
    {
      key: "quote",
      title: "样式：引用块",
      sample: "引用文字",
      caption: "Quote",
      styleId: "Quote",
      fontSize: 11.5,
      defaultWeight: 400,
      defaultColor: "#475569",
      extraStyle: { fontStyle: "italic", borderLeft: "2.5px solid #94a3b8", paddingLeft: 5 },
    },
    {
      key: "callout",
      title: "样式：高亮提示框",
      sample: "提示框",
      caption: "Callout",
      fontSize: 11.5,
      defaultWeight: 500,
      defaultColor: "#1e3a8a",
      extraStyle: { padding: "1px 5px", borderLeft: "2.5px solid #2563eb", backgroundColor: "#eff6ff", borderRadius: 2 },
    },
    {
      key: "code",
      title: "样式：代码块",
      sample: "code()",
      caption: "代码块",
      fontSize: 11,
      defaultWeight: 500,
      defaultColor: "#0f172a",
      extraStyle: { fontFamily: "ui-monospace, SFMono-Regular, monospace", backgroundColor: "#f1f5f9", padding: "1px 5px", borderRadius: 3 },
    },
  ];

  return (
    <div className="ed-rb-row ed-styles-dock">
      <div className="ed-styles-quick-strip">
        {quickCards.map((card) => {
          const pv = card.styleId ? customStylePreview[card.styleId] : undefined;
          return (
            <button
              key={card.key}
              type="button"
              className={"ed-rb-style ed-rb-style-card ed-style-card-compact" + (currentBlockValue === card.key ? " active" : "")}
              title={card.title}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onApplyBlockStylePreset(card.key)}
            >
              <span
                className="ed-rb-style-sample"
                style={{
                  fontSize: card.fontSize,
                  fontWeight: pv?.bold ? 700 : card.defaultWeight,
                  fontStyle: pv?.italic ? "italic" : "normal",
                  color: pv?.color ?? card.defaultColor,
                }}
              >
                {card.sample}
              </span>
              <span className="ed-rb-style-caption">{card.caption}</span>
            </button>
          );
        })}
      </div>

      <div className="ed-rb-stack">
        <div className="ed-rb-row">
          <RibbonMenu icon="more" label="全部样式" title="展开全部 11 种内置样式卡片">
            <div className="ed-note-dock-menu ed-styles-gallery-pop" onClick={(e) => e.stopPropagation()}>
              <div className="ed-note-dock-sec-title">内置样式库（点击应用到当前段落）</div>
              <div className="ed-styles-gallery-grid">
                {allGalleryCards.map((card) => {
                  const pv = card.styleId ? customStylePreview[card.styleId] : undefined;
                  return (
                    <button
                      key={card.key}
                      type="button"
                      className={"ed-styles-gallery-item" + (currentBlockValue === card.key ? " is-active" : "")}
                      title={card.title}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={(e) => {
                        onApplyBlockStylePreset(card.key);
                        e.currentTarget.closest("details")?.removeAttribute("open");
                      }}
                    >
                      <span
                        className="ed-rb-style-sample"
                        style={{
                          fontSize: card.fontSize,
                          fontWeight: pv?.bold ? 700 : card.defaultWeight,
                          fontStyle: pv?.italic ? "italic" : "normal",
                          color: pv?.color ?? card.defaultColor,
                          ...card.extraStyle,
                        }}
                      >
                        {card.sample}
                      </span>
                      <span className="ed-rb-style-caption">{card.caption}</span>
                    </button>
                  );
                })}
              </div>
              <div className="ed-rb-menu-divider" />
              <div className="ed-styles-gallery-actions">
                <button
                  type="button"
                  className="ed-rb-menu-item"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    syncFromCurrentSelection();
                    e.currentTarget.closest("details")?.removeAttribute("open");
                  }}
                >
                  按当前选区更新同类样式
                </button>
                <button
                  type="button"
                  className="ed-rb-menu-item"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    onClearFormatting();
                    e.currentTarget.closest("details")?.removeAttribute("open");
                  }}
                >
                  清除当前段落格式
                </button>
              </div>
            </div>
          </RibbonMenu>

          <RibbonMenu icon="field" label="修改样式" title="修改内置样式的字体/字号/颜色/行距并同步全文">
            <div className="ed-note-dock-menu ed-note-settings-menu" onClick={(e) => e.stopPropagation()}>
              <div className="ed-note-dock-sec-title">编辑样式定义（同步全文与 DOCX）</div>
              <label className="ed-note-dock-row">
                <span>目标样式</span>
                <select
                  aria-label="修改目标样式"
                  value={editStyleId}
                  onChange={(e) => setEditStyleId(e.target.value as BuiltinStyleId)}
                >
                  {EDITABLE_STYLE_IDS.map((id) => (
                    <option key={id} value={id}>{BUILTIN_DOCX_STYLES[id].label}</option>
                  ))}
                </select>
              </label>
              <label className="ed-note-dock-row">
                <span>字体</span>
                <select
                  aria-label="样式字体"
                  value={draftFont}
                  onChange={(e) => setDraftFont(e.target.value)}
                >
                  {STYLE_FONT_OPTIONS.map((f) => (
                    <option key={f.value} value={f.value}>{f.label}</option>
                  ))}
                </select>
              </label>
              <div className="ed-note-dock-row">
                <span>字号 / 行距</span>
                <div className="ed-note-dock-inline">
                  <select
                    aria-label="样式字号"
                    value={draftSize}
                    onChange={(e) => setDraftSize(Number(e.target.value) || 10.5)}
                  >
                    {STYLE_SIZE_OPTIONS.map((sz) => (
                      <option key={sz} value={sz}>{sz}pt</option>
                    ))}
                  </select>
                  <select
                    aria-label="样式行距"
                    value={draftLineHeight}
                    onChange={(e) => setDraftLineHeight(Number(e.target.value) || 1.5)}
                  >
                    {STYLE_LINE_HEIGHT_OPTIONS.map((lh) => (
                      <option key={lh} value={lh}>{lh}x</option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="ed-note-dock-row">
                <span>修饰与颜色</span>
                <div className="ed-note-dock-inline">
                  <button
                    type="button"
                    className={"ed-style-mini-toggle" + (draftBold ? " is-active" : "")}
                    onClick={() => setDraftBold((v) => !v)}
                  >
                    B
                  </button>
                  <button
                    type="button"
                    className={"ed-style-mini-toggle" + (draftItalic ? " is-active" : "")}
                    style={{ fontStyle: "italic" }}
                    onClick={() => setDraftItalic((v) => !v)}
                  >
                    I
                  </button>
                  <input
                    type="color"
                    aria-label="样式颜色"
                    className="ed-rb-color-pick-mini"
                    value={draftColor.startsWith("#") ? draftColor : `#${draftColor}`}
                    onChange={(e) => setDraftColor(e.target.value.toUpperCase())}
                  />
                  <select
                    aria-label="样式对齐"
                    value={draftAlign}
                    onChange={(e) => setDraftAlign(e.target.value as "left" | "center" | "right" | "justify")}
                  >
                    <option value="left">左</option>
                    <option value="center">中</option>
                    <option value="right">右</option>
                    <option value="justify">两端</option>
                  </select>
                </div>
              </div>
              <div className="ed-styles-edit-footer">
                <button
                  type="button"
                  className="ed-styles-edit-btn"
                  onClick={resetDraftStyle}
                >
                  恢复默认
                </button>
                <button
                  type="button"
                  className="ed-styles-edit-btn is-primary"
                  onClick={(e) => {
                    applyDraftStyle();
                    e.currentTarget.closest("details")?.removeAttribute("open");
                  }}
                >
                  应用到全文
                </button>
              </div>
            </div>
          </RibbonMenu>
        </div>

        <div className="ed-rb-row">
          <RibbonMenu icon="theme" label="主题" title="文档主题">
            <div className="ed-rb-menu-list ed-pgnum-dock-menu" role="menu" aria-label="文档主题">
              {Object.values(DOCUMENT_THEMES).map((theme) => {
                const h1Color = theme.styles.Heading1?.colorHex ?? "#0F4761";
                const h2Color = theme.styles.Heading2?.colorHex ?? "#156082";
                return (
                  <button
                    key={theme.id}
                    type="button"
                    className={"ed-rb-menu-item" + (activeThemeId === theme.id ? " active" : "")}
                    title={theme.description}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={(e) => {
                      onApplyThemePreset(theme.id);
                      e.currentTarget.closest("details")?.removeAttribute("open");
                    }}
                  >
                    <span className="ed-theme-item-left">
                      <span className="ed-theme-swatches" aria-hidden="true">
                        <i style={{ background: h1Color }} />
                        <i style={{ background: h2Color }} />
                      </span>
                      <span>{theme.label}</span>
                    </span>
                    <span className="ed-pgnum-menu-hint">{activeThemeId === theme.id ? "✓" : ""}</span>
                  </button>
                );
              })}
            </div>
          </RibbonMenu>
          <RibbonMedButton
            icon="resetSize"
            label="同步全文"
            title="按当前段落的字体/字号/颜色/加粗更新该样式预设，并同步全文同类型段落及 word/styles.xml"
            onClick={syncFromCurrentSelection}
          />
        </div>
      </div>
    </div>
  );
}
