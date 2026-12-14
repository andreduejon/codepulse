/**
 * The Menu's Branches tab: the branch checked out, the one the log shows, Clear filter, then the local branches (the
 * current first) and the remote ones, each section folding. Plain: the hook gives it the app's branches and what a row
 * does.
 */
import { isDetachedRow, localBranchRef, remoteBranchRef } from "../../core/git/log";
import type { Branch, GraphRow } from "../../core/git/types";
import type { SettingItem } from "./menu-items-types";

/** Each branch's graph colour, from the first row the graph draws on it. */
export function branchColors(rows: readonly GraphRow[]): ReadonlyMap<string, number> {
  const map = new Map<string, number>();
  for (const r of rows) if (r.branchName && !map.has(r.branchName)) map.set(r.branchName, r.nodeColor);
  return map;
}

export interface BranchTabInput {
  branches: readonly Branch[];
  currentBranch: string;
  /** The branch the log shows: null shows all of them. */
  shown: string | null;
  /** A branch chosen to view (Clear filter clears it). */
  viewing: boolean;
  colorIndex: (name: string) => number;
  collapsed: { local: () => boolean; remote: () => boolean };
  toggle: { local: () => void; remote: () => void };
  /** Shows a branch in the log, or every branch (null), and closes the Menu. */
  view: (branch: string | null) => void;
}

export function branchItems(input: BranchTabInput): SettingItem[] {
  // A detached HEAD is in the badge above as HEAD: Git's row for it names no branch to show.
  const locals = input.branches.filter(b => !b.isRemote && !isDetachedRow(b.name));
  const remotes = input.branches.filter(b => b.isRemote);
  const { currentBranch, shown } = input;
  const branchItem = (
    b: { name: string; upstream?: string; ahead?: number; behind?: number },
    view = b.name,
  ): SettingItem => ({
    kind: "branch",
    ...b,
    run: () => input.view(view),
  });
  const result: SettingItem[] = [
    { kind: "header", label: "Checked out" },
    {
      kind: "badge",
      name: currentBranch || "(unknown)",
      colorIndex: currentBranch ? input.colorIndex(currentBranch) : 0,
      dimmed: !currentBranch,
    },
    { kind: "header", label: "Showing" },
    shown
      ? { kind: "badge", name: shown, colorIndex: input.colorIndex(shown) }
      : { kind: "badge", name: "(all branches)", colorIndex: 0, dimmed: true },
    { kind: "header", label: "Actions" },
    { kind: "action", label: "Clear filter", disabled: () => !input.viewing, run: () => input.view(null) },
    {
      kind: "section",
      label: "Local",
      count: locals.length,
      collapsed: input.collapsed.local,
      toggle: input.toggle.local,
    },
  ];
  if (!input.collapsed.local()) {
    if (locals.length === 0) result.push({ kind: "info", label: "", get: () => "(no local branches)" });
    else
      for (const b of [...locals].sort((a, b) => (a.isCurrent ? -1 : b.isCurrent ? 1 : a.name.localeCompare(b.name))))
        result.push(branchItem(b, localBranchRef(b.name)));
  }
  if (remotes.length > 0) {
    result.push({
      kind: "section",
      label: "Remote",
      count: remotes.length,
      collapsed: input.collapsed.remote,
      toggle: input.toggle.remote,
    });
    if (!input.collapsed.remote())
      for (const b of [...remotes].sort((a, b) => a.name.localeCompare(b.name)))
        result.push(branchItem({ name: b.name }, remoteBranchRef(b.name)));
  }
  return result;
}

/** The widest ahead and behind counts of the branches shown: their columns line up. */
export function branchTrackWidths(items: readonly SettingItem[]): { addColWidth: number; delColWidth: number } {
  let addColWidth = 0;
  let delColWidth = 0;
  for (const item of items) {
    if (item.kind !== "branch" || item.upstream == null) continue;
    addColWidth = Math.max(addColWidth, `↑${item.ahead ?? 0}`.length);
    delColWidth = Math.max(delColWidth, `↓${item.behind ?? 0}`.length);
  }
  return { addColWidth, delColWidth };
}
