import type { KeyEvent, Renderable } from "@opentui/core";

/** Mutable ref populated by a detail view for app.tsx to call */
export interface DetailNavRef {
  /** Number of interactive items currently visible */
  itemCount: number;
  /** Activate the item at the current cursor index. Returns true if it was a jump-to-commit action. */
  activateCurrentItem: () => boolean;
  /** Direction of the last jump: "child" means we selected a child entry, "parent" means we selected a parent entry */
  lastJumpFrom: "child" | "parent" | null;
  /** Pending jump direction — persists across interactiveItems recomputations.
   *  Set by handleJumpToCommit, cleared by app.tsx commit-change effect on non-jump navigation. */
  pendingJumpDirection: "child" | "parent" | null;
  /**
   * The tab the next commit's details open on instead of their provider's first: the Dashboard's "Show in" jumps to
   * the event's own (a pull request's: Pull requests; an OpenShift warning's: Events). Read once.
   */
  pendingTab?: string;
  /** Move the detail cursor to the file with the given path (if visible in the current tab). */
  scrollToFile: (filePath: string) => void;
  /** Element refs for all interactive items, indexed by item position in the flat list. */
  itemRefs: Renderable[];
  /** Coalesced scroll-into-view timer for fast cursor movement. */
  scrollTimer?: ReturnType<typeof setTimeout>;
  /** Row shortcuts of the active tab (e.g. `v` on a vulnerable dependency); true when handled. */
  handleKey?: (event: KeyEvent) => boolean;
  /** Native detail-filter input owns typing before app shortcuts run. */
  handleFilterKey?: (event: KeyEvent) => boolean;
  /** Reveal the current row after a filter or scan resets its cursor. */
  scrollToCursor?: () => void;
}

export function createDetailNavRef(): DetailNavRef {
  return {
    itemCount: 0,
    activateCurrentItem: () => false,
    lastJumpFrom: null,
    pendingJumpDirection: null,
    scrollToFile: () => {},
    itemRefs: [],
  };
}
