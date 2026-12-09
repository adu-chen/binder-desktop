/**
 * WEB/ED 共享的同步栅栏（纯函数）。
 *
 * - `shouldUseFastPatch`：Rust 只回传受影响页 XML 的前提是页序未变；reorder 会保持页数，
 *   因此必须比较实际顺序，否则预览会停在旧顺序（Batch 1 S3）。
 * - `isSelectionStale`：删除/撤销/换页后选中 key 可能已不存在，Ribbon 与画布不应继续
 *   宣称存在选中对象（S5）。
 */

import type { DeckProjection, SlideObjectProjection } from "../../../services/docServicePptx";
import { objectKey } from "./types";

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-381
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SlideOrderBeforeAfter | out=OrderUnchangedBoolean | does_not=own_decision
 */
export function isSlideOrderUnchanged(
  prevSlidePaths: readonly string[],
  nextProjection: DeckProjection,
): boolean {
  if (prevSlidePaths.length !== nextProjection.slides.length) return false;
  return nextProjection.slides.every((slide, idx) => slide.slidePart === prevSlidePaths[idx]);
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-382
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PatchPlanInput | out=FastPatchBoolean | does_not=own_decision
 */
export function shouldUseFastPatch(args: {
  hasArchive: boolean;
  affectedSlideParts: readonly string[];
  prevSlidePaths: readonly string[];
  nextProjection: DeckProjection;
}): boolean {
  const { hasArchive, affectedSlideParts, prevSlidePaths, nextProjection } = args;
  if (!hasArchive) return false;
  if (affectedSlideParts.length === 0) return false;
  if (!affectedSlideParts.every((part) => part.startsWith("ppt/slides/slide"))) {
    return false;
  }
  return isSlideOrderUnchanged(prevSlidePaths, nextProjection);
}

/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-383
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=SelectionAndSlideState | out=SelectionStaleBoolean | does_not=own_decision
 */
export function isSelectionStale(
  objects: readonly SlideObjectProjection[],
  selectedKey: string | null,
): boolean {
  if (!selectedKey) return false;
  return !objects.some((obj) => objectKey(obj) === selectedKey);
}
