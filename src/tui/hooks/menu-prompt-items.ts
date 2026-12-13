/**
 * Menu → Prompts: the prompt each copy as JSON carries for an LLM. Enabled turns them on or off, Scope says whose they
 * are (the set for every repository, or this repository's own), Copy chooses which copy, from a list of every
 * provider's, and the rows below change that one's prompt.
 */
import {
  type CopyCommand,
  type CopyPromptChange,
  type CopyPromptSet,
  type CopyPromptSettings,
  PROMPT_SCOPES,
  type PromptScope,
  promptsEnabled,
  promptsInUse,
  promptText,
  withEnabled,
  withPromptText,
} from "../../core/copy-prompts";
import type { SettingItem } from "./menu-items-types";

/** The prompt's lines in the tab: a default prompt shows whole, a longer one scrolls while it is edited. */
export const PROMPT_LINES = 5;

/** A copy as the list names it: its provider, then its row's label (`GitHub · Copy run as JSON`). */
export interface NamedCopy {
  copy: CopyCommand;
  name: string;
}

export function promptItems(opts: {
  copies: readonly NamedCopy[];
  /** The prompts as the open repository sees them. */
  settings: () => CopyPromptSettings;
  /** The copy chosen: its id. */
  chosen: () => string;
  choose: (id: string) => void;
  save: (change: CopyPromptChange) => void;
}): SettingItem[] {
  const first = opts.copies[0];
  if (!first) return [{ kind: "header", label: "No provider copies as JSON", tone: "muted" }];
  const current = () => opts.copies.find(entry => entry.copy.id === opts.chosen()) ?? first;
  /** The set the rows change: the one the copies carry. */
  const set = () => promptsInUse(opts.settings());
  /** Saved into the set of the scope: the repository's own starts as the set for every repository. */
  const change = (next: CopyPromptSet) =>
    opts.save(opts.settings().scope === "repository" ? { repository: next } : { global: next });
  const enabled = () => promptsEnabled(set());
  return [
    {
      kind: "toggle",
      label: "Enabled",
      explanation: "On: each copy as JSON carries its prompt as the JSON's first field, for the LLM it is pasted into.",
      get: enabled,
      set: on => change(withEnabled(set(), on)),
    },
    {
      kind: "cycle",
      label: "Scope",
      explanation:
        "global: one set of prompts for every repository. repository: this repository's own, starting as the global ones.",
      options: [...PROMPT_SCOPES],
      get: () => opts.settings().scope,
      set: scope => {
        const settings = opts.settings();
        // The repository's own set, the first time: the global one, to change from there.
        const own = scope === "repository" && !settings.repository ? { repository: settings.global } : {};
        opts.save({ scope: scope as PromptScope, ...own });
      },
    },
    {
      kind: "select",
      label: "Copy",
      explanation: "Which copy as JSON the rows below change.",
      options: opts.copies.map(entry => entry.name),
      get: () => current().name,
      set: name => {
        const entry = opts.copies.find(copy => copy.name === name);
        if (entry) opts.choose(entry.copy.id);
      },
    },
    {
      kind: "editable",
      label: "Prompt",
      explanation: "What the copy asks of the LLM it is pasted into. Empty: the copy is the JSON alone.",
      placeholder: "No prompt",
      lines: PROMPT_LINES,
      muted: () => !enabled(),
      get: () => promptText(set(), current().copy),
      set: text => change(withPromptText(set(), current().copy, text)),
    },
    {
      kind: "action",
      label: "Reset to default",
      explanation: "The prompt codepulse comes with.",
      disabled: () => promptText(set(), current().copy) === current().copy.prompt,
      run: () => change(withPromptText(set(), current().copy, current().copy.prompt)),
    },
  ];
}
