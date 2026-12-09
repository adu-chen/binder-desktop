import type { PptxPreviewDeck } from "../../../pptxEngine";

function sameMediaUrls(
  a: Record<string, string>,
  b: Record<string, string>,
): boolean {
  const keysA = Object.keys(a);
  const keysB = Object.keys(b);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (a[k] !== b[k]) return false;
  }
  return true;
}

/**
 * 单页增量预览复用：
 * 当一次 Rust `apply_ops` 仅影响部分 `affectedSlideParts` 且页数与路径对齐时，
 * 保留未修改幻灯片的对象引用，使 `memo(PptxThumbItem)` 跳过所有未变页面的重渲染。
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-417
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=PreviewDeckAndPatch | out=MergedPreviewDeck | does_not=own_decision
 */
export function mergeIncrementalPreviewDeck(
  prevDeck: PptxPreviewDeck | undefined,
  nextDeck: PptxPreviewDeck,
  affectedSlideParts: string[] | undefined,
): PptxPreviewDeck {
  if (!prevDeck || !affectedSlideParts || affectedSlideParts.length === 0) {
    return nextDeck;
  }
  const prevSlides = prevDeck.deck.slides;
  const nextSlides = nextDeck.deck.slides;
  if (prevSlides.length !== nextSlides.length) {
    return nextDeck;
  }
  // If any affected part is a presentation/theme-level part (not a single slide), do full refresh
  const allSlideParts = affectedSlideParts.every((p) => p.startsWith("ppt/slides/slide"));
  if (!allSlideParts) {
    return nextDeck;
  }
  const affectedSet = new Set(affectedSlideParts);
  let reusedCount = 0;
  const mergedSlides = nextSlides.map((ns, idx) => {
    const ps = prevSlides[idx];
    if (ps && ps.path === ns.path && !affectedSet.has(ns.path)) {
      reusedCount += 1;
      return ps;
    }
    return ns;
  });
  if (reusedCount === 0) {
    return nextDeck;
  }
  const mediaUrls = sameMediaUrls(prevDeck.mediaUrls, nextDeck.mediaUrls)
    ? prevDeck.mediaUrls
    : nextDeck.mediaUrls;

  return {
    ...nextDeck,
    mediaUrls,
    deck: {
      ...nextDeck.deck,
      slides: mergedSlides,
    },
  };
}
