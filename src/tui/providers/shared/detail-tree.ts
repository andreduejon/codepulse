import type { Renderable } from "@opentui/core";
import { type Accessor, createEffect, createSignal, on, onCleanup, untrack } from "solid-js";
import type { DetailMemory } from "../../components/detail-memory";
import type { DetailNavRef } from "../../components/detail-types";
import type { RowShortcut } from "./open-row";

export interface DetailTabNavProps {
  mouseEnabled?: boolean;
  onMouseFocus?: () => void;
  navRef?: DetailNavRef;
  detailCursorIndex: () => number;
  detailFocused: () => boolean;
  setDetailCursorAction: (action: string | null) => void;
  setDetailCursorIndex: (idx: number) => void;
  setDetailCursorShortcut?: (shortcut: RowShortcut | null) => void;
  memory?: DetailMemory;
}

export function toggleInSet<T>(set: ReadonlySet<T>, value: T): Set<T> {
  const next = new Set(set);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
}

export function useCommitReload(opts: {
  sha: () => string;
  fetchCommitData?: (sha: string, force?: boolean) => Promise<void>;
  loading?: () => boolean | undefined;
  unavailable?: () => string | null | undefined;
  afterReload?: (sha: string) => Promise<void>;
}) {
  const [reloadingSha, setReloadingSha] = createSignal<string | null>(null);
  const busy = () => !!opts.loading?.() || reloadingSha() === opts.sha();
  const reload = async () => {
    if (busy() || opts.unavailable?.()) return;
    const sha = opts.sha();
    setReloadingSha(sha);
    try {
      await opts.fetchCommitData?.(sha, true);
      if (opts.afterReload && untrack(opts.sha) === sha) await opts.afterReload(sha);
    } finally {
      if (untrack(reloadingSha) === sha) setReloadingSha(null);
    }
  };
  return { busy, reload };
}

/**
 * Shared keyboard/nav wiring for provider detail trees. Keeps the last `itemCount` on cleanup because
 * the compact dialog's footer reads it non-reactively while the other layout's tab mounts.
 */
export function useDetailTree(
  opts: Readonly<{
    navRef?: DetailNavRef;
    /** Every row's key, in cursor order. */
    keys: Accessor<readonly string[]>;
    activate: () => boolean;
    detailCursorIndex: () => number;
    setDetailCursorIndex: (index: number) => void;
    /**
     * The cursor keeps its row when rows come or go above it (controls that show once data arrives), instead of its
     * place: what was under it stays under it.
     */
    followKey?: boolean;
  }>,
): {
  /** The `ref` of the row with this key. A row that goes stays out of `navRef`, which follows `keys`. */
  ref: (key: string) => (element: Renderable) => void;
} {
  const refsByKey = new Map<string, Renderable>();
  const indexByKey = new Map<string, number>();
  const itemRefs: Renderable[] = [];

  createEffect(() => {
    const keys = opts.keys();
    indexByKey.clear();
    itemRefs.length = keys.length;
    keys.forEach((key, index) => {
      indexByKey.set(key, index);
      itemRefs[index] = refsByKey.get(key) as Renderable;
    });
    if (!opts.navRef) return;
    opts.navRef.itemRefs = itemRefs;
    opts.navRef.itemCount = keys.length;
    opts.navRef.activateCurrentItem = opts.activate;
  });

  // Mutable refs track the key under the cursor across reactive updates; a cursor reset won't be pulled back.
  let cursorKey: string | undefined;
  let cursorAt = -1;
  if (opts.followKey)
    createEffect(
      on(opts.detailCursorIndex, index => {
        cursorKey = untrack(opts.keys)[index];
        cursorAt = index;
      }),
    );

  createEffect(() => {
    const keys = opts.keys();
    const count = keys.length;
    const cursor = untrack(opts.detailCursorIndex);
    const kept = opts.followKey && cursorKey !== undefined && cursor === cursorAt ? keys.indexOf(cursorKey) : -1;
    if (count === 0) opts.setDetailCursorIndex(0);
    else if (kept >= 0 && kept !== cursor) opts.setDetailCursorIndex(kept);
    else if (cursor < 0 || cursor >= count) opts.setDetailCursorIndex(Math.max(0, Math.min(count - 1, cursor)));
    if (opts.followKey) {
      cursorAt = untrack(opts.detailCursorIndex);
      cursorKey = keys[cursorAt];
    }
  });

  onCleanup(() => {
    refsByKey.clear();
    indexByKey.clear();
    itemRefs.length = 0;
    // Enter must not reach a tree that is gone (the dashboard's Info fallback has no rows of its own). Only its own
    // action: another view may have taken the ref already.
    if (opts.navRef && opts.navRef.activateCurrentItem === opts.activate) opts.navRef.activateCurrentItem = () => false;
  });

  const ref = (key: string) => (element: Renderable) => {
    refsByKey.set(key, element);
    const index = indexByKey.get(key);
    if (index !== undefined) itemRefs[index] = element;
  };
  return { ref };
}
