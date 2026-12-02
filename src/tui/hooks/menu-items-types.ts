export type MenuTab = "repository" | "branch" | "providers";

export type SettingItem =
  | { kind: "header"; label: string; tone?: "accent" | "muted"; get?: () => string }
  | { kind: "info"; label: string; get: () => string; valid?: () => boolean }
  /**
   * A tool codepulse or a provider needs: its name, what needs it (muted), its version or `not on PATH`, ✓ or ✗;
   * `checking…` until known. One the repository doesn't need is muted with `–`, unchecked. A missing one explains itself
   * in a tooltip (`missing`); Enter checks it again (`recheck`).
   */
  | {
      kind: "requirement";
      label: string;
      note: string;
      needed: boolean;
      check: () => { found: boolean; version: string | null } | null;
      missing: string;
      recheck: () => void;
    }
  | { kind: "copyable"; label: string; get: () => string; onForget?: () => void; visualPrefix?: string }
  | {
      kind: "toggle";
      label: string;
      hotkey?: string;
      get: () => boolean;
      set: (v: boolean) => void;
      disabled?: () => boolean;
      needsReload?: boolean;
    }
  | {
      kind: "cycle";
      label: string;
      hotkey?: string;
      options: string[];
      get: () => string;
      set: (v: string) => void;
      needsReload?: boolean;
    }
  | { kind: "dialog"; label: string; hotkey?: string; dialogId: "theme"; get: () => string }
  | { kind: "action"; label: string; hotkey?: string; get?: () => string; run: () => void; disabled?: () => boolean }
  | { kind: "section"; label: string; count: number; collapsed: () => boolean; toggle: () => void }
  | { kind: "badge"; name: string; colorIndex: number; dimmed?: boolean }
  | { kind: "branch"; name: string; run: () => void; upstream?: string; ahead?: number; behind?: number }
  | {
      kind: "editable";
      label: string;
      placeholder?: string;
      get: () => string;
      set: (v: string) => void;
      valid?: () => boolean;
      showValidity?: boolean;
      isDraftValid?: (v: string) => boolean;
      keepEditingOnSave?: boolean;
      staySelectedOnSave?: boolean;
      fullWidth?: boolean;
    };

/** Usable width for copyable text: dialog=70 - 2(paddingX=1) - 8(paddingX=4) = 60 */
export const COPYABLE_VISIBLE_WIDTH = 60;

/** Whether the cursor stops on a row: what it can change, open, copy, run or check again (not a header or a fact). */
export const isSelectable = (item: SettingItem): boolean =>
  (item.kind === "toggle" && !item.disabled?.()) ||
  item.kind === "cycle" ||
  item.kind === "dialog" ||
  item.kind === "branch" ||
  item.kind === "section" ||
  item.kind === "copyable" ||
  item.kind === "editable" ||
  item.kind === "requirement" ||
  (item.kind === "action" && !item.disabled?.());
