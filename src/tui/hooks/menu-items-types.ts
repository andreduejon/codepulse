import type { ToolCheck } from "../../core/requirements";

export type MenuTab = "repository" | "branch" | "providers";

export type SettingItem =
  | { kind: "header"; label: string; tone?: "accent" | "muted"; get?: () => string }
  | { kind: "info"; label: string; get: () => string; valid?: () => boolean; explanation?: string }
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
      valid?: () => boolean | null;
      showValidity?: boolean;
      isDraftValid?: (v: string) => boolean;
      keepEditingOnSave?: boolean;
      staySelectedOnSave?: boolean;
      fullWidth?: boolean;
      keepStart?: boolean;
    };

export const COPYABLE_VISIBLE_WIDTH = 60;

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
