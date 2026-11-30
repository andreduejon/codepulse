import { INFO_TAB, STASHES_TAB } from "../../core/app-state";
import type { RefInfo } from "../../core/git/types";
import { BADGE_NAME_MAX, BADGES_SHOWN_MAX } from "../constants";
import type { ProviderRef, RefOpens } from "../providers/module";
import { cellWidth } from "../utils/terminal-text";

/** A badge before a graph row's subject: a Git ref, or a name a provider adds (a namespace, a pull request). */
export interface RowBadge {
  name: string;
  type?: RefInfo["type"];
  isCurrent: boolean;
  /** A provider's, in its colour; a Git ref's is in its lane's. */
  provider?: boolean;
  muted?: boolean;
  /** Never shortened (a pull request's number, the stashes' count): it goes into `+N` instead. */
  whole?: boolean;
  /** A provider's: what it stands for and the merge the graph previews under the mouse (a pull request's). */
  about?: ProviderRef["about"];
  preview?: ProviderRef["preview"];
  /** Where a click on it goes. */
  open?: RefOpens;
}

/** Which `+N` a badge folds into: the Git refs', the stashes' own, or the provider's names'. In this order in a row. */
export type BadgeGroup = "ref" | "stash" | "provider";
export const BADGE_GROUPS: readonly BadgeGroup[] = ["ref", "stash", "provider"];

export const badgeGroup = (badge: RowBadge): BadgeGroup =>
  badge.provider ? "provider" : badge.type === "stash" ? "stash" : "ref";

/** A click on a branch's, a tag's or HEAD's badge: the Info tab, which names them with their upstreams. */
export const INFO_OPEN: RefOpens = { tab: INFO_TAB };
/** A click on the stashes' badge: the Stashes tab, its first stash. */
export const STASHES_OPEN: RefOpens = { tab: STASHES_TAB };

/** Tags first, then branches, remotes, the stashes, the working tree, HEAD last. */
const REF_ORDER: Record<string, number> = { tag: 0, branch: 1, remote: 2, stash: 3, uncommitted: 4, head: 5 };

/**
 * A row's badges in display order: its Git refs, then the provider's names. The stashes' badge only where their tab
 * is, the Git view, and never cut (its count would go).
 */
export function rowBadges(
  refs: readonly RefInfo[],
  provided: readonly ProviderRef[],
  gitView: boolean,
): readonly RowBadge[] {
  // Most rows have none: they share one empty list, as they share the empty layout.
  if (refs.length === 0 && provided.length === 0) return NO_BADGES;
  const git = refs
    .filter(ref => gitView || ref.type !== "stash")
    .sort((a, b) => (REF_ORDER[a.type] ?? 9) - (REF_ORDER[b.type] ?? 9))
    .map(
      (ref): RowBadge =>
        ref.type === "stash"
          ? { ...ref, open: STASHES_OPEN, whole: true }
          : ref.type === "uncommitted"
            ? { ...ref }
            : { ...ref, open: INFO_OPEN },
    );
  return [
    ...git,
    ...provided.map(({ name, muted, whole, about, preview, open }) => ({
      name,
      isCurrent: false,
      provider: true,
      muted,
      whole,
      about,
      preview,
      open,
    })),
  ];
}

const NO_BADGES: readonly RowBadge[] = [];
/** A row without badges: shown none, no `+N`. */
const NO_LAYOUT: BadgeLayout = {
  shown: NO_BADGES,
  hidden: { ref: NO_BADGES, stash: NO_BADGES, provider: NO_BADGES },
  maxLength: BADGE_NAME_MAX,
};

/** What of a row's badges shows (in display order), what each group's `+N` holds, and where names are cut. */
export interface BadgeLayout {
  shown: readonly RowBadge[];
  hidden: Readonly<Record<BadgeGroup, readonly RowBadge[]>>;
  maxLength: number;
}

/**
 * A row's badges in `room` columns. Each group shows at most BADGES_SHOWN_MAX; the rest of each go into its own `+N`.
 * When the row is tight, names are cut shorter (down to 8 columns), then more go into the `+N`s, the least important
 * first: the checked-out branch (or a detached HEAD) stays longest, then the provider's names (what its view is
 * about), then the other refs, the stashes last. When not even one fits, the most important still shows, cut to 8.
 */
export function layoutBadges(badges: readonly RowBadge[], room: number): BadgeLayout {
  const split = (kept: ReadonlySet<RowBadge>, maxLength: number): BadgeLayout => ({
    shown: badges.filter(badge => kept.has(badge)),
    hidden: {
      ref: badges.filter(badge => badgeGroup(badge) === "ref" && !kept.has(badge)),
      stash: badges.filter(badge => badgeGroup(badge) === "stash" && !kept.has(badge)),
      provider: badges.filter(badge => badgeGroup(badge) === "provider" && !kept.has(badge)),
    },
    maxLength,
  });
  if (badges.length === 0) return NO_LAYOUT;
  const rank = (badge: RowBadge) => (badge.isCurrent ? 0 : badge.provider ? 1 : badgeGroup(badge) === "stash" ? 3 : 2);
  const byPriority = [...badges].sort((a, b) => rank(a) - rank(b));
  const capped = new Set(
    BADGE_GROUPS.flatMap(group => byPriority.filter(badge => badgeGroup(badge) === group).slice(0, BADGES_SHOWN_MAX)),
  );
  const candidates = byPriority.filter(badge => capped.has(badge));
  // A `+N`: its text + 2, plus one gap.
  const countWidth = (hidden: number) => (hidden > 0 ? `+${hidden}`.length + 3 : 0);
  for (let count = candidates.length; count >= 1; count--) {
    const kept = new Set(candidates.slice(0, count));
    const layout = split(kept, BADGE_NAME_MAX);
    const overflow = BADGE_GROUPS.reduce((sum, group) => sum + countWidth(layout.hidden[group].length), 0);
    // Each shown badge: its name (cut at `cap`) + 2, one gap between badges and one after them. Short names (`dev`)
    // take only their own width, so they are not folded into `+N` for the room a long name would need.
    const needed = (cap: number) =>
      layout.shown.reduce(
        (sum, badge) => sum + (badge.whole ? cellWidth(badge.name) : Math.min(cellWidth(badge.name), cap)) + 3,
        0,
      ) + overflow;
    for (let cap = BADGE_NAME_MAX; cap >= 8; cap--) {
      if (needed(cap) <= room) return { ...layout, maxLength: cap };
    }
  }
  // Not even one fits: the most important stays anyway, cut to 8 columns, and the subject gives way. A row of `+N`s
  // alone would name nothing.
  return split(new Set(candidates.slice(0, 1)), 8);
}
