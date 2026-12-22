import type { ToolCheck } from "../../core/requirements";
import type { Suggestion, SuggestionLookup } from "../../core/settings/suggestions";

export type MenuTab = "repository" | "branch" | "providers" | "prompts";

export type SettingItem =
  | { kind: "header"; label: string; tone?: "accent" | "muted"; get?: () => string }
  | { kind: "info"; label: string; get: () => string; valid?: () => boolean; explanation?: string }
  /**
   * A tool codepulse or a provider needs: its name, its version, `not on PATH` or `doesn't run`, ✓ or ✗; `checking…` until known. Its
   * tooltip says who needs it for which files (`neededFor`), or when missing, what happens without it (`missing`);
   * Enter checks it again (`recheck`).
   */
  | {
      kind: "requirement";
      label: string;
      check: () => ToolCheck | null;
      neededFor: string;
      missing: string;
      recheck: () => void;
    }
  | {
      kind: "copyable";
      label: string;
      get: () => string;
      onForget?: () => void;
      visualPrefix?: string;
      explanation?: string;
    }
  | {
      kind: "toggle";
      label: string;
      /** What it does, in a tooltip under the mouse: the guided setup's banner says the same. */
      explanation?: string;
      hotkey?: string;
      get: () => boolean;
      set: (v: boolean) => void;
      disabled?: () => boolean;
      needsReload?: boolean;
    }
  | {
      kind: "cycle";
      label: string;
      explanation?: string;
      hotkey?: string;
      options: string[];
      get: () => string;
      set: (v: string) => void;
      needsReload?: boolean;
    }
  /** One of a list's values: Enter opens the list under it (Menu → Prompts' Copy). */
  | {
      kind: "select";
      label: string;
      explanation?: string;
      options: readonly string[];
      /** A word muted beside an option in the list: `changed`. */
      optionNote?: (option: string) => string | undefined;
      get: () => string;
      set: (v: string) => void;
    }
  | { kind: "dialog"; label: string; hotkey?: string; dialogId: "theme"; get: () => string; explanation?: string }
  | {
      kind: "action";
      label: string;
      hotkey?: string;
      get?: () => string;
      run: () => void;
      disabled?: () => boolean;
      explanation?: string;
    }
  | { kind: "section"; label: string; count: number; collapsed: () => boolean; toggle: () => void }
  | { kind: "badge"; name: string; colorIndex: number; dimmed?: boolean }
  | { kind: "branch"; name: string; run: () => void; upstream?: string; ahead?: number; behind?: number }
  | {
      kind: "editable";
      label: string;
      explanation?: string;
      placeholder?: string;
      get: () => string;
      set: (v: string) => void;
      /** ✓ or ✗ after the value; null: no mark yet (a command that hasn't run). */
      valid?: () => boolean | null;
      showValidity?: boolean;
      isDraftValid?: (v: string) => boolean;
      keepEditingOnSave?: boolean;
      staySelectedOnSave?: boolean;
      fullWidth?: boolean;
      /** Cut at the end, keeping the start (a command's program), instead of keeping the end (an address's path). */
      keepStart?: boolean;
      /** Values its list offers as it is edited (what other repositories use), as the guided setup's. */
      suggestions?: () => Suggestion[];
      /** What its list reads from a server as it is edited (Jenkins' jobs), before `suggestions`. */
      lookup?: () => SuggestionLookup | undefined;
      /**
       * A text of several lines (a prompt): it shows whole under its label, wrapped at words, its box as tall as its
       * lines, and is edited there. Enter saves it, as any field's.
       */
      multiline?: boolean;
      /**
       * The most characters it takes: past them, what is typed or pasted is left out. A field of several lines counts
       * them under its text (`412/1000`).
       */
      maxLength?: number;
    };

/** Usable width for copyable text: dialog=70 - 2(paddingX=1) - 8(paddingX=4) = 60 */
export const COPYABLE_VISIBLE_WIDTH = 60;

/** Whether the cursor stops on a row: what it can change, open, copy, run or check again (not a header or a fact). */
export const isSelectable = (item: SettingItem): boolean =>
  (item.kind === "toggle" && !item.disabled?.()) ||
  item.kind === "cycle" ||
  item.kind === "select" ||
  item.kind === "dialog" ||
  item.kind === "branch" ||
  item.kind === "section" ||
  item.kind === "copyable" ||
  item.kind === "editable" ||
  item.kind === "requirement" ||
  (item.kind === "action" && !item.disabled?.());

/** The footer's verb for the row the cursor is on, by its kind. */
export const FOOTER_VERBS: Partial<Record<SettingItem["kind"], string>> = {
  copyable: "copy",
  toggle: "toggle",
  cycle: "cycle",
  select: "choose",
  dialog: "open",
  action: "confirm",
  branch: "view",
  editable: "edit",
  requirement: "check again",
};

/** A row's value as the Menu shows it beside its label; none for a header, a branch, a section, a badge or a tool. */
export const valueDisplay = (item: SettingItem): string => {
  if (
    item.kind === "header" ||
    item.kind === "branch" ||
    item.kind === "section" ||
    item.kind === "badge" ||
    item.kind === "requirement"
  )
    return "";
  if (item.kind === "action") return item.get?.() ?? "";
  if (item.kind === "toggle") return item.get() ? "on" : "off";
  return item.get();
};
