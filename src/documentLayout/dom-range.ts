/**
 * Reusable Range: Blink fixes up every live Range on each DOM removal, so
 * per-word probe Ranges make later ProseMirror re-renders crawl. Do not nest.
 */
/**
 * @GOV
 * codes:    UTIL-ED-ED-EDIT-047
 * type:     UTIL
 * chain:    ED-EDIT
 * rules:    []
 * boundary: in=NoInput | out=ReusableRangeFactory | does_not=own_decision
 */
export function rangeSlot(): () => Range {
  let range: Range | undefined
  return () => (range ??= document.createRange())
}
