import type { KeyEvent } from "@opentui/core";
import { createEffect, onCleanup } from "solid-js";
import type { DetailNavRef } from "../../components/detail-types";
import { useSystem } from "../../context/ports";

export type RowShortcut = { key: string; desc: string };

export const OPEN_ROW_SHORTCUT: RowShortcut = { key: "o", desc: "open" };

export function useOpenRowShortcut(
  opts: Readonly<{
    navRef?: DetailNavRef;
    detailFocused: () => boolean;
    url: () => string | null | undefined;
    setDetailCursorShortcut?: (shortcut: RowShortcut | null) => void;
    otherKeys?: (event: KeyEvent) => boolean;
  }>,
): void {
  const system = useSystem();
  const currentUrl = () => (opts.detailFocused() ? opts.url() || null : null);
  const handleKey = (event: KeyEvent) => {
    if (opts.otherKeys?.(event)) return true;
    if (event.name !== "o" || event.ctrl || event.meta || event.shift) return false;
    const url = currentUrl();
    if (!url) return false;
    system.openUrl(url);
    return true;
  };

  createEffect(() => opts.setDetailCursorShortcut?.(currentUrl() ? OPEN_ROW_SHORTCUT : null));
  createEffect(() => {
    if (opts.navRef) opts.navRef.handleKey = handleKey;
  });
  // Only while this tab still owns the keys: the other layout's details may have mounted first and set their own.
  onCleanup(() => {
    if (opts.navRef && opts.navRef.handleKey !== handleKey) return;
    if (opts.navRef) opts.navRef.handleKey = undefined;
    opts.setDetailCursorShortcut?.(null);
  });
}
