import {
  openPptxForPreview,
  refreshPptxPreviewIncremental,
  patchPptxPreviewSlideParts,
  isPptxFile,
  type PptxPreviewDeck,
  type Slide,
  type SlideDeck,
  type SlideElement,
  type SlideSize,
  type EmbeddedFontFace,
} from "../components/prv/pptxEngineBridge";
import type { TextElement } from "../components/prv/pptx-parser/types";

/**
 * PPTX 前端引擎桥接层（Route A · 纯 Rust DOC 单一写入权威）：
 * 前端仅负责只读解析、增量单页热更新与会话投影缓存，不再保留任何前端 JSZip 写回路径。
 */
export const PPTX_ENGINE_VERSION = "2.0.0";

export {
  openPptxForPreview,
  refreshPptxPreviewIncremental,
  patchPptxPreviewSlideParts,
  isPptxFile,
  type PptxPreviewDeck,
  type Slide,
  type SlideDeck,
  type SlideElement,
  type SlideSize,
  type EmbeddedFontFace,
  type TextElement,
};

export * from "./v2SessionStore";
