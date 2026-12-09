/**
 * Loop control for self-scheduled pagination passes.
 * Pagination layout loop (Apache-2.0 modified derivative, see THIRD-PARTY-NOTICES.txt).
 *
 * A pass that applies decorations asks for one more pass to measure the DOM
 * with them in place. A decision that flips on every pass would ask forever;
 * this chain refuses a request whose cause already repeated enough times and
 * enforces a hard upper bound on follow-up passes.
 */

export const MAX_FOLLOW_UP_PASSES = 6;
/** The same cause may legitimately re-fire a few times as layout settles. */
const MAX_SAME_REASON = 3;

export type FollowUpVerdict = "run" | "repeat" | "cap";

/**
 * @GOV
 * codes: BR-ED-DATA-003-RB-ED-ED-EDIT-040
 * type: RB
 * chain: ED-EDIT
 * rules: BR-ED-DATA-003
 * boundary: in=paginationFollowUpReasonAndDirtyIndex | out=FollowUpVerdict | does_not=mutate_document_or_dom
 */
export class FollowUpChain {
  /** Reasons across the whole chain, in request order. */
  readonly log: string[] = [];
  /** Follow-up passes this chain has run. */
  passes = 0;
  /** Requests refused as a loop. */
  stops = 0;
  private counts = new Map<string, number>();
  /** Causes already waiting for the next pass: re-asking is not a repeat. */
  private pending = new Set<string>();
  /** Causes refused for the rest of the chain. */
  private refused = new Map<string, FollowUpVerdict>();

  /** A pass that was not self-scheduled starts a new chain. */
  reset(): void {
    this.log.length = 0;
    this.passes = 0;
    this.stops = 0;
    this.counts.clear();
    this.pending.clear();
    this.refused.clear();
  }

  /** A follow-up pass started: the causes it answers are no longer pending. */
  beginPass(): void {
    this.passes += 1;
    this.pending.clear();
  }

  request(reason: string, dirtyIndex: number | null): FollowUpVerdict {
    const key = dirtyIndex === null ? reason : `${reason}@${dirtyIndex}`;
    const earlier = this.refused.get(key);
    if (earlier) {
      this.log.push(`${reason}!${earlier}`);
      return earlier;
    }
    this.log.push(reason);
    if (this.pending.has(key)) return "run";
    const n = (this.counts.get(key) ?? 0) + 1;
    this.counts.set(key, n);
    let verdict: FollowUpVerdict = "run";
    if (this.passes >= MAX_FOLLOW_UP_PASSES) verdict = "cap";
    else if (n > MAX_SAME_REASON) verdict = "repeat";
    if (verdict === "run") {
      this.pending.add(key);
    } else {
      this.stops += 1;
      this.refused.set(key, verdict);
      this.log[this.log.length - 1] = `${reason}!${verdict}`;
    }
    return verdict;
  }
}
