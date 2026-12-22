export type MenuKeyMode = "normal" | "token-edit";
export type MenuSelectableKind = "editable" | "other" | null;

export type MenuKeyAction =
  | "none"
  | "close"
  | "move-down"
  | "move-up"
  | "activate"
  | "forget"
  | "pull"
  | "start-edit"
  | "save-edit"
  | "cancel-edit"
  | "prev-tab"
  | "next-tab";

export interface MenuKeyInput {
  mode: MenuKeyMode;
  keyName: string;
  shift?: boolean;
  ctrl?: boolean;
  meta?: boolean;
  option?: boolean;
  selectedKind: MenuSelectableKind;
  /** The field edited has several lines (a prompt): ↑/↓ move in it. */
  multiline?: boolean;
}

export interface MenuKeyDecision {
  action: MenuKeyAction;
  consume: boolean;
}

export function routeMenuKey(input: MenuKeyInput): MenuKeyDecision {
  const { mode, keyName, selectedKind } = input;

  // `q` quits from the dialog itself, never while a field is being edited (it is a letter there).
  if (mode === "token-edit") {
    switch (keyName) {
      case "escape":
        return { action: "cancel-edit", consume: true };
      case "return":
      case "kpenter":
        // A field of several lines: shift+enter, ctrl+enter and alt+enter (where the terminal tells them apart) are a
        // new line, as ctrl+j is. The field takes them.
        if (input.multiline && (input.shift || input.ctrl || input.meta)) return { action: "none", consume: false };
        return { action: "save-edit", consume: true };
      case "up":
      case "down":
        return { action: "none", consume: !input.multiline };
      default:
        return { action: "none", consume: false };
    }
  }

  switch (keyName) {
    case "escape":
      return { action: "close", consume: true };
    case "down":
      return { action: "move-down", consume: true };
    case "up":
      return { action: "move-up", consume: true };
    case "left":
    case "h":
      return { action: "prev-tab", consume: true };
    case "right":
    case "l":
      return { action: "next-tab", consume: true };
    case "return":
      return { action: selectedKind === "editable" ? "start-edit" : "activate", consume: true };
    case "f":
      if (input.ctrl) return { action: "pull", consume: true };
      // Only a bare f forgets: alt+f is another key.
      return input.meta || input.option ? { action: "none", consume: false } : { action: "forget", consume: true };
    default:
      return { action: "none", consume: false };
  }
}
