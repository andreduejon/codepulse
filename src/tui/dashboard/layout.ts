/** The Dashboard's columns in the terminal: how many characters the Branch column takes. */

/** The longest branch name the Branch column shows whole; a longer one ends in `…`. */
export const BRANCH_MAX = 20;
/** The least it shows whole, in a narrow terminal: `feature/pay…`. */
export const BRANCH_MIN = 12;

/**
 * The longest branch shown whole in a terminal this wide: 20 from 100 columns, below that a sixth of it (at least 12).
 * At 80 columns the Event column keeps the room a long branch would take.
 */
export const branchMax = (width: number): number =>
  width >= 100 ? BRANCH_MAX : Math.max(BRANCH_MIN, Math.floor(width / 6));

/** `feature/payments-retry-…` for a name longer than `max`. */
export const cutBranch = (name: string, max = BRANCH_MAX) => (name.length <= max ? name : `${name.slice(0, max - 1)}…`);

/**
 * The Branch column: as wide as the longest branch read (at most `max`) and its header, plus one of padding. Every
 * event read counts, shown or not, so a filter or a hidden provider never moves the columns.
 */
export function branchColumnWidth(events: readonly { branch?: string }[], max = BRANCH_MAX): number {
  let longest = "Branch".length;
  for (const event of events) if (event.branch) longest = Math.max(longest, event.branch.length);
  return Math.min(longest, max) + 1;
}
