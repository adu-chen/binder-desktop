import { PackageArchive, resolveTarget } from "./pptx-parser/zip";
import { parseClrMap, parseTheme, type Theme } from "./pptx-parser/theme";
import {
  parseSlide,
  parseDecorations,
  type ParseContext,
} from "./pptx-parser/parse";
import {
  parsePlaceholderMap,
  parseMasterTextStyles,
  parseDefaultTextStyle,
  type TextStyleLevels,
} from "./pptx-parser/placeholder";
import {
  listEmbeddedFonts,
  type EmbeddedFontFace,
} from "./pptx-parser/embedded-fonts";
import { getSlideNotes } from "./pptx-parser/notes";
import type {
  Slide,
  SlideDeck,
  SlideElement,
  SlideSize,
} from "./pptx-parser/types";
import { mediaSrc } from "../../services/prvService";

export type {
  Slide,
  SlideDeck,
  SlideElement,
  SlideSize,
  EmbeddedFontFace,
};

export interface PptxPreviewDeck {
  deck: SlideDeck;
  /** Map from internal zip media path (e.g. 'ppt/media/image1.png') to renderable data URL */
  mediaUrls: Record<string, string>;
  /** Speaker notes plain text indexed by slide index (0-based) */
  notesBySlide: string[];
  /** Extracted embedded font faces from the presentation */
  embeddedFonts: EmbeddedFontFace[];
  /** Cached in-memory ZIP archive for zero-copy per-slide XML hot-patching */
  archive?: PackageArchive;
  /** Count of ppt/media/* entries at load time to detect media additions */
  mediaCount?: number;
}

/**
 * 是否为前端原生 PPTX 预览支持格式（.pptx 走前端 prv/pptx-parser 只读渲染）。
 */
/**
 * @GOV
 * codes:    UTIL-PRV-PRV-VIEW-080
 * type:     UTIL
 * chain:    PRV-VIEW
 * rules:    []
 * boundary: in=DocumentRelPath | out=PptxFileBoolean | does_not=own_decision
 */
export function isPptxFile(relPath: string): boolean {
  const ext = relPath.toLowerCase().split(".").pop() ?? "";
  return ext === "pptx";
}

function partMediaRels(archive: PackageArchive, partPath: string): Map<string, string> {
  const media = new Map<string, string>();
  for (const rel of archive.readRels(partPath).values()) {
    if (rel.type.endsWith("/image")) {
      media.set(rel.id, resolveTarget(partPath, rel.target));
    }
  }
  return media;
}

function hfState(xml: string | undefined, attr: "ftr" | "sldNum" | "dt"): "on" | "off" | "unset" {
  if (!xml) return "unset";
  const hf = /<p:hf\b[^>]*\/?>/.exec(xml)?.[0];
  if (!hf) return "unset";
  if (new RegExp(`\\b${attr}="(?:1|true)"`).test(hf)) return "on";
  if (new RegExp(`\\b${attr}="(?:0|false)"`).test(hf)) return "off";
  return "unset";
}

function buildDecorations(
  archive: PackageArchive,
  slidePath: string,
  slideXml: string,
  slide: Slide,
  layoutXml: string | undefined,
  masterXml: string | undefined,
  parts: {
    layoutPath?: string;
    masterPath?: string;
    theme?: Theme;
    masterPlaceholders?: ReturnType<typeof parsePlaceholderMap>;
    masterTextStyles?: ReturnType<typeof parseMasterTextStyles>;
    defaultTextStyle?: TextStyleLevels;
  },
): SlideElement[] {
  const out: SlideElement[] = [];
  let slideNum: number | undefined;
  try {
    const idx = archive.readPresentation().slidePaths.indexOf(slidePath);
    if (idx >= 0) slideNum = idx + 1;
  } catch {
    /* ignore missing slide number */
  }

  const HF_ALL = ["ftr", "sldNum", "dt"] as const;
  const enabled = new Set(
    HF_ALL.filter((k) => {
      const l = hfState(layoutXml, k);
      const m = hfState(masterXml, k);
      if (l === "off" || m === "off") return false;
      return l === "on" || m === "on";
    }),
  );
  const slidePh = new Set(
    slide.elements.map((e) => (e as { placeholder?: string }).placeholder).filter(Boolean),
  );
  const hasPh = (xml: string | undefined, type: string) =>
    !!xml && new RegExp(`<p:ph\\b[^>]*type="${type}"`).test(xml);

  const slideHidesInherited = /<p:sld\b[^>]*showMasterSp="(?:0|false)"/.test(slideXml);
  const masterShown =
    !slideHidesInherited &&
    !(layoutXml && /<p:sldLayout\b[^>]*showMasterSp="(?:0|false)"/.test(layoutXml));

  if (masterXml && parts.masterPath) {
    const hfTypes = new Set([...enabled].filter((k) => !slidePh.has(k) && !hasPh(layoutXml, k)));
    if (masterShown || hfTypes.size) {
      const ctx: ParseContext = {
        theme: parts.theme,
        mediaRels: partMediaRels(archive, parts.masterPath),
        defaultTextStyle: parts.defaultTextStyle,
      };
      out.push(
        ...parseDecorations(masterXml, ctx, {
          hfTypes,
          hideShapes: !masterShown,
          ...(slideNum != null ? { slideNum } : {}),
        }),
      );
    }
  }
  if (layoutXml && parts.layoutPath) {
    const hfTypes = new Set([...enabled].filter((k) => !slidePh.has(k)));
    if (!slideHidesInherited || hfTypes.size) {
      const ctx: ParseContext = {
        theme: parts.theme,
        mediaRels: partMediaRels(archive, parts.layoutPath),
        masterPlaceholders: parts.masterPlaceholders,
        masterTextStyles: parts.masterTextStyles,
        defaultTextStyle: parts.defaultTextStyle,
      };
      out.push(
        ...parseDecorations(layoutXml, ctx, {
          hfTypes,
          hideShapes: slideHidesInherited,
          ...(slideNum != null ? { slideNum } : {}),
        }),
      );
    }
  }
  return out;
}

function parseSlideFromArchive(archive: PackageArchive, slidePath: string): Slide | null {
  const slideXml = archive.readText(slidePath);
  if (slideXml == null) return null;

  const chain = archive.resolveSlideChain(slidePath);
  const ctx: ParseContext = {};
  const layoutXml = (chain.layoutPath ? archive.readText(chain.layoutPath) : undefined) ?? undefined;
  const masterXml = (chain.masterPath ? archive.readText(chain.masterPath) : undefined) ?? undefined;
  if (chain.themePath) {
    const themeXml = archive.readText(chain.themePath);
    if (themeXml) {
      ctx.theme = parseTheme(themeXml);
      ctx.theme.clrMap = parseClrMap(masterXml, layoutXml, slideXml);
      ctx.themeMediaRels = partMediaRels(archive, chain.themePath);
    }
  }
  if (layoutXml) {
    ctx.layoutPlaceholders = parsePlaceholderMap(layoutXml, ctx.theme);
    ctx.layoutBg = layoutXml;
    if (chain.layoutPath) ctx.layoutMediaRels = partMediaRels(archive, chain.layoutPath);
  }
  if (masterXml) {
    ctx.masterPlaceholders = parsePlaceholderMap(masterXml, ctx.theme);
    ctx.masterTextStyles = parseMasterTextStyles(masterXml, ctx.theme);
    ctx.masterBg = masterXml;
    if (chain.masterPath) ctx.masterMediaRels = partMediaRels(archive, chain.masterPath);
  }
  const presXml = archive.readText("ppt/presentation.xml");
  if (presXml) ctx.defaultTextStyle = parseDefaultTextStyle(presXml, ctx.theme);

  const rels = archive.readRels(slidePath);
  const mediaRels = new Map<string, string>();
  const chartXmls = new Map<string, string>();
  const chartMediaRels = new Map<string, Map<string, string>>();
  const chartUserShapes = new Map<string, string>();
  const chartStyleRels = new Set<string>();
  const chartThemeOverrides = new Map<string, string>();
  const avRels = new Map<string, { target: string; external?: boolean }>();
  const diagramDrawings = new Map<string, string>();
  const diagramDatas = new Map<string, string>();
  const diagramMediaRels = new Map<string, Map<string, string>>();
  const diagramLayouts = new Map<string, string>();
  const diagramColors = new Map<string, string>();
  const vmlPreviews = new Map<string, string>();
  const hlinkRels = new Map<string, string>();
  let slideOrder: string[] | undefined;

  for (const rel of rels.values()) {
    if (rel.type.endsWith("/hyperlink")) {
      hlinkRels.set(rel.id, rel.target);
    } else if (rel.type.endsWith("/slide")) {
      slideOrder ??= archive.readPresentation().slidePaths;
      const idx = slideOrder.indexOf(resolveTarget(slidePath, rel.target));
      if (idx >= 0) hlinkRels.set(rel.id, `slide:${idx}`);
    } else if (rel.type.endsWith("/image")) {
      mediaRels.set(rel.id, resolveTarget(slidePath, rel.target));
    } else if (rel.type.endsWith("/chart") || rel.type.endsWith("/chartEx")) {
      const target = resolveTarget(slidePath, rel.target);
      const xml = archive.readText(target);
      if (xml) {
        chartXmls.set(rel.id, xml);
        chartMediaRels.set(rel.id, partMediaRels(archive, target));
        for (const sub of archive.readRels(target).values()) {
          if (sub.type.endsWith("/chartUserShapes")) {
            const usXml = archive.readText(resolveTarget(target, sub.target));
            if (usXml) chartUserShapes.set(rel.id, usXml);
          }
          if (sub.type.endsWith("/chartStyle")) chartStyleRels.add(rel.id);
          if (sub.type.endsWith("/themeOverride")) {
            const ovXml = archive.readText(resolveTarget(target, sub.target));
            if (ovXml) chartThemeOverrides.set(rel.id, ovXml);
          }
        }
      }
    } else if (/\/(?:video|audio|media)$/.test(rel.type)) {
      const external = rel.targetMode === "External";
      avRels.set(rel.id, {
        target: external ? rel.target : resolveTarget(slidePath, rel.target),
        ...(external ? { external: true } : {}),
      });
    } else if (rel.type.endsWith("/vmlDrawing")) {
      const vmlPath = resolveTarget(slidePath, rel.target);
      const vml = archive.readText(vmlPath);
      if (vml) {
        const vmlRels = archive.readRels(vmlPath);
        for (const m of vml.matchAll(/<v:shape\b([^>]*)>([\s\S]*?)<\/v:shape>/g)) {
          const relid = /<v:imagedata\b[^>]*\bo:relid="([^"]+)"/.exec(m[2]!)?.[1];
          const imgRel = relid ? vmlRels.get(relid) : undefined;
          if (!imgRel) continue;
          const target = resolveTarget(vmlPath, imgRel.target);
          for (const key of ["id", "o:spid"]) {
            const v = new RegExp(`\\b${key}="([^"]+)"`).exec(m[1]!)?.[1];
            if (v) vmlPreviews.set(v, target);
          }
        }
      }
    } else if (rel.type.endsWith("/diagramData")) {
      const dataPath = resolveTarget(slidePath, rel.target);
      const dataXml = archive.readText(dataPath);
      if (dataXml) diagramDatas.set(rel.id, dataXml);
      const relId = dataXml
        ? /<dsp:dataModelExt\b[^>]*\brelId="([^"]+)"/.exec(dataXml)?.[1]
        : undefined;
      let resolvedDrawing = false;
      if (relId) {
        const drawRel = rels.get(relId) ?? archive.readRels(dataPath).get(relId);
        const basePath = rels.get(relId) ? slidePath : dataPath;
        const drawingPath = drawRel ? resolveTarget(basePath, drawRel.target) : undefined;
        const drawingXml = drawingPath ? archive.readText(drawingPath) : undefined;
        if (drawingXml && drawingPath) {
          diagramDrawings.set(rel.id, drawingXml);
          diagramMediaRels.set(rel.id, partMediaRels(archive, drawingPath));
          resolvedDrawing = true;
        }
      }
      // Fallback: when dataN.xml is absent or omits dsp:dataModelExt, match a direct
      // slide-level diagramDrawing relationship (preferring matching index N, else first available).
      if (!resolvedDrawing) {
        const dataNum = /data(\d+)\.xml$/i.exec(rel.target)?.[1];
        const drawingRels = [...rels.values()].filter((r) => r.type.endsWith("/diagramDrawing"));
        const matchedRel =
          (dataNum
            ? drawingRels.find((r) =>
                new RegExp(`drawing${dataNum}\\.xml$`, "i").test(r.target),
              )
            : undefined) ?? drawingRels[0];
        if (matchedRel) {
          const drawingPath = resolveTarget(slidePath, matchedRel.target);
          const drawingXml = archive.readText(drawingPath);
          if (drawingXml) {
            diagramDrawings.set(rel.id, drawingXml);
            diagramMediaRels.set(rel.id, partMediaRels(archive, drawingPath));
          }
        }
      }
    } else if (rel.type.endsWith("/diagramLayout")) {
      const xml = archive.readText(resolveTarget(slidePath, rel.target));
      if (xml) diagramLayouts.set(rel.id, xml);
    } else if (rel.type.endsWith("/diagramColors")) {
      const xml = archive.readText(resolveTarget(slidePath, rel.target));
      if (xml) diagramColors.set(rel.id, xml);
    }
  }

  ctx.mediaRels = mediaRels;
  ctx.chartXmls = chartXmls;
  if (chartMediaRels.size) ctx.chartMediaRels = chartMediaRels;
  if (chartUserShapes.size) ctx.chartUserShapes = chartUserShapes;
  if (chartStyleRels.size) ctx.chartStyleRels = chartStyleRels;
  ctx.chartThemeOverrides = chartThemeOverrides;
  if (hlinkRels.size) ctx.hlinkRels = hlinkRels;
  if (avRels.size) ctx.avRels = avRels;
  if (diagramDrawings.size) ctx.diagramDrawings = diagramDrawings;
  if (diagramDatas.size) ctx.diagramDatas = diagramDatas;
  if (diagramMediaRels.size) ctx.diagramMediaRels = diagramMediaRels;
  if (diagramLayouts.size) ctx.diagramLayouts = diagramLayouts;
  if (diagramColors.size) ctx.diagramColors = diagramColors;
  if (vmlPreviews.size) ctx.vmlPreviews = vmlPreviews;
  ctx.tableStyles = archive.readText("ppt/tableStyles.xml") ?? undefined;

  const slide = parseSlide({
    path: slidePath,
    slideXml,
    layoutPath: chain.layoutPath,
    masterPath: chain.masterPath,
    ctx,
  });

  const decorations = buildDecorations(archive, slidePath, slideXml, slide, layoutXml, masterXml, {
    layoutPath: chain.layoutPath,
    masterPath: chain.masterPath,
    theme: ctx.theme,
    masterPlaceholders: ctx.masterPlaceholders,
    masterTextStyles: ctx.masterTextStyles,
    defaultTextStyle: ctx.defaultTextStyle,
  });
  if (decorations.length) slide.decorations = decorations;

  return slide;
}

function mimeForPath(path: string): string | null {
  const ext = path.toLowerCase().split(".").pop() ?? "";
  switch (ext) {
    case "png":
      return "image/png";
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "gif":
      return "image/gif";
    case "webp":
      return "image/webp";
    case "svg":
      return "image/svg+xml";
    case "bmp":
      return "image/bmp";
    default:
      return null;
  }
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

/**
 * @GOV
 * codes: BR-PRV-DATA-001-RB-PRV-PRV-VIEW-041, BR-PRV-DATA-002-RB-PRV-PRV-VIEW-041
 * type: RB
 * chain: PRV-VIEW
 * rules: BR-PRV-DATA-001, BR-PRV-DATA-002
 * boundary: in=rawPptxArchiveBytes | out=readOnlyPptxPreviewDeck | delegate=parseSlide | does_not=mutate_source_pptx_file
 */
export async function openPptxForPreview(bytes: Uint8Array): Promise<PptxPreviewDeck> {
  const archive = await PackageArchive.open(bytes);
  const { size, slidePaths } = archive.readPresentation();

  const slides: Slide[] = [];
  const notesBySlide: string[] = [];
  for (const slidePath of slidePaths) {
    const slide = parseSlideFromArchive(archive, slidePath);
    if (slide) {
      slides.push(slide);
      notesBySlide.push(getSlideNotes(archive, slidePath));
    }
  }

  let mediaCount = 0;
  const mediaUrls: Record<string, string> = {};
  for (const [entryPath, entryBytes] of archive.entries) {
    if (!entryPath.startsWith("ppt/media/")) continue;
    mediaCount += 1;
    const mime = mimeForPath(entryPath);
    if (!mime) continue;
    mediaUrls[entryPath] = `data:${mime};base64,${uint8ToBase64(entryBytes)}`;
  }

  const embeddedFonts = listEmbeddedFonts(archive);

  return {
    deck: { slides, size, originalHash: archive.originalHash },
    mediaUrls,
    notesBySlide,
    embeddedFonts,
    archive,
    mediaCount,
  };
}

/**
 * 零解压单页热更新（差异 4 终态）：
 * 直接将 Rust `doc.pptx_get_slide_parts` 返回的受影响页 UTF-8 XML 覆写进内存 `PackageArchive.entries`，
 * 仅重解析受影响的 1~N 页，跳过整包 Base64 IPC 传输、ZIP 解压与媒体/字体重建（实测耗时 ~1-2ms）。
 */
/**
 * @GOV
 * codes:    BR-PRV-DATA-002-EFFECT-PRV-PRV-VIEW-003
 * type:     EFFECT
 * chain:    PRV-VIEW
 * rules:    BR-PRV-DATA-002
 * boundary: in=PreviewDeckAndUpdatedParts | out=PatchedPreviewDeckOrNull | effect=memory | does_not=own_db_truth
 */
export function patchPptxPreviewSlideParts(
  prevDeck: PptxPreviewDeck,
  updatedParts: Record<string, string>,
  affectedSlideParts: string[],
): PptxPreviewDeck | null {
  const archive = prevDeck.archive;
  if (!archive || affectedSlideParts.length === 0) return null;
  const encoder = new TextEncoder();
  for (const [partPath, xmlText] of Object.entries(updatedParts)) {
    archive.entries.set(partPath, encoder.encode(xmlText));
  }
  const affectedSet = new Set(affectedSlideParts);
  const slides = prevDeck.deck.slides.map((prevSlide) => {
    if (!affectedSet.has(prevSlide.path)) return prevSlide;
    return parseSlideFromArchive(archive, prevSlide.path) ?? prevSlide;
  });
  const notesBySlide = prevDeck.notesBySlide.map((prevNote, idx) => {
    const sp = prevDeck.deck.slides[idx]?.path;
    if (!sp || !affectedSet.has(sp)) return prevNote;
    return getSlideNotes(archive, sp);
  });
  return {
    ...prevDeck,
    deck: {
      ...prevDeck.deck,
      slides,
    },
    notesBySlide,
  };
}

/**
 * 解析级单页增量刷新（M1 性能优化）：
 * 当 `affectedSlideParts` 仅包含具体幻灯片且页数/路径顺序与 `prevDeck` 对齐时，
 * 仅对受影响的幻灯片执行 `parseSlideFromArchive` / `getSlideNotes`，
 * 仅对新增 `ppt/media/*` 条目执行 Base64 编码，并直接复用未变页、已有 `mediaUrls` 与 `embeddedFonts`。
 */
/**
 * @GOV
 * codes:    BR-PRV-DATA-002-API-PRV-PRV-VIEW-020
 * type:     API
 * chain:    PRV-VIEW
 * rules:    BR-PRV-DATA-002
 * boundary: in=PreviewDeckAndRefreshOptions | out=RefreshedPreviewDeck | does_not=own_decision
 */
export async function refreshPptxPreviewIncremental(
  prevDeck: PptxPreviewDeck | undefined,
  bytes: Uint8Array,
  affectedSlideParts: string[] | undefined,
): Promise<PptxPreviewDeck> {
  if (
    !prevDeck ||
    !affectedSlideParts ||
    affectedSlideParts.length === 0 ||
    !affectedSlideParts.every((p) => p.startsWith("ppt/slides/slide"))
  ) {
    return openPptxForPreview(bytes);
  }

  const archive = await PackageArchive.open(bytes);
  const { size, slidePaths } = archive.readPresentation();
  if (
    slidePaths.length !== prevDeck.deck.slides.length ||
    slidePaths.some((p, idx) => prevDeck.deck.slides[idx]?.path !== p)
  ) {
    return openPptxForPreview(bytes);
  }

  const affectedSet = new Set(affectedSlideParts);
  const slides: Slide[] = prevDeck.deck.slides.map((prevSlide, idx) => {
    const slidePath = slidePaths[idx]!;
    if (!affectedSet.has(slidePath)) return prevSlide;
    return parseSlideFromArchive(archive, slidePath) ?? prevSlide;
  });

  const notesBySlide: string[] = prevDeck.notesBySlide.map((prevNote, idx) => {
    const slidePath = slidePaths[idx]!;
    if (!affectedSet.has(slidePath)) return prevNote;
    return getSlideNotes(archive, slidePath);
  });

  let mediaUrls = prevDeck.mediaUrls;
  let mediaCloned = false;
  let mediaCount = 0;
  for (const [entryPath, entryBytes] of archive.entries) {
    if (!entryPath.startsWith("ppt/media/")) continue;
    mediaCount += 1;
    if (entryPath in mediaUrls) continue;
    const mime = mimeForPath(entryPath);
    if (!mime) continue;
    if (!mediaCloned) {
      mediaUrls = { ...prevDeck.mediaUrls };
      mediaCloned = true;
    }
    mediaUrls[entryPath] = `data:${mime};base64,${uint8ToBase64(entryBytes)}`;
  }

  return {
    deck: { slides, size, originalHash: archive.originalHash },
    mediaUrls,
    notesBySlide,
    embeddedFonts: prevDeck.embeddedFonts,
    // Keep the fast per-slide patch path (and the media-count guard that relies on it) usable
    // after an incremental refresh; dropping these made every later op fall back to a full
    // package IPC transfer (S1).
    archive,
    mediaCount,
  };
}

/**
 * 经受控只读通道 `prv.media_src`（X-FORBID-004 守界）加载工作区内 `.pptx` 字节并解析为只读预览模型。
 */
/**
 * @GOV
 * codes:    BR-PRV-DATA-002-API-PRV-PRV-VIEW-021
 * type:     API
 * chain:    PRV-VIEW
 * rules:    BR-PRV-DATA-002
 * boundary: in=RelPathAndBytesLoader | out=PptxPreviewDeck | does_not=own_decision
 */
export async function loadPptxPreviewDeck(
  relPath: string,
  customBytesLoader?: (relPath: string) => Promise<Uint8Array>,
): Promise<PptxPreviewDeck> {
  if (customBytesLoader) {
    const bytes = await customBytesLoader(relPath);
    return openPptxForPreview(bytes);
  }
  const url = await mediaSrc(relPath);
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`读取演示文稿失败 (${res.status})`);
  }
  const buf = await res.arrayBuffer();
  return openPptxForPreview(new Uint8Array(buf));
}
