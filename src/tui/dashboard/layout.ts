export const BRANCH_MAX = 20;

export const cutBranch = (name: string, max = BRANCH_MAX) => (name.length <= max ? name : `${name.slice(0, max - 1)}…`);

/**
 * The Branch column: as wide as the longest branch read (at most BRANCH_MAX) and its header, plus one of padding. Every
 * event read counts, shown or not, so a filter or a hidden provider never moves the columns.
 */
export function branchColumnWidth(events: readonly { branch?: string }[]): number {
  let longest = "Branch".length;
  for (const event of events) if (event.branch) longest = Math.max(longest, event.branch.length);
  return Math.min(longest, BRANCH_MAX) + 1;
}
