/**
 * Menu → Prompts: the prompt each copy as JSON carries for an AI assistant. Enabled turns them on or off, Scope says
 * whose they are (the set for every repository, or this repository's own), Copy chooses which copy, from a list of
 * every provider's, and the rows below change that one's prompt. Each row saves one change.
 */
import {
  type CopyCommand,
  type CopyPromptChange,
  type CopyPromptSettings,
  PROMPT_SCOPES,
  type PromptScope,
  promptsEnabled,
  promptsInUse,
  promptText,
} from "../../core/copy-prompts";
import type { SettingItem } from "./menu-items-types";

/** The most characters a prompt takes. */
export const PROMPT_MAX_LENGTH = 1000;

/**
 * What a copy copies, as the Copy row names it after its provider (`GitHub · run`): its row's label without `Copy` and
 * `as JSON`, which the row says already. A label of another shape stays whole.
 */
export const copySubject = (copy: CopyCommand): string => copy.label.replace(/^Copy (.+) as JSON$/, "$1");

/** A copy as the list names it: its provider, then what it copies (`GitHub · run`). */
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
  /** Saves one change. */
  save: (change: CopyPromptChange) => void;
}): SettingItem[] {
  const first = opts.copies[0];
  if (!first) return [{ kind: "header", label: "No copies as JSON", tone: "muted" }];
  const current = () => opts.copies.find(entry => entry.copy.id === opts.chosen()) ?? first;
  /** The set the rows show: the one the copies carry. */
  const set = () => promptsInUse(opts.settings());
  const enabled = () => promptsEnabled(set());
  return [
    {
      kind: "toggle",
      label: "Enabled",
      explanation:
        "On: each copy as JSON carries its prompt as the JSON's first field, for the AI assistant it is pasted into.",
      get: enabled,
      set: on => opts.save({ kind: "enabled", enabled: on, in: opts.settings().scope }),
    },
    {
      kind: "cycle",
      label: "Scope",
      explanation:
        "global: one set of prompts for every repository. repository: this repository's own, starting as the global ones.",
      options: [...PROMPT_SCOPES],
      get: () => opts.settings().scope,
      set: scope => opts.save({ kind: "scope", scope: scope as PromptScope }),
    },
    {
      kind: "select",
      label: "Copy",
      explanation: "Which copy as JSON the rows below change.",
      options: opts.copies.map(entry => entry.name),
      // Which prompts differ from the one they came with, without opening each.
      optionNote: name => {
        const entry = opts.copies.find(copy => copy.name === name);
        return entry && promptText(set(), entry.copy) !== entry.copy.prompt ? "changed" : undefined;
      },
      get: () => current().name,
      set: name => {
        const entry = opts.copies.find(copy => copy.name === name);
        if (entry) opts.choose(entry.copy.id);
      },
    },
    {
      kind: "action",
      label: "Reset to default",
      explanation: "Brings back the prompt codepulse comes with. Off while the prompt is that one.",
      disabled: () => promptText(set(), current().copy) === current().copy.prompt,
      run: () =>
        opts.save({ kind: "text", copy: current().copy, text: current().copy.prompt, in: opts.settings().scope }),
    },
    {
      kind: "editable",
      label: "Edit prompt",
      placeholder: "No prompt",
      multiline: true,
      maxLength: PROMPT_MAX_LENGTH,
      get: () => promptText(set(), current().copy),
      set: text => opts.save({ kind: "text", copy: current().copy, text, in: opts.settings().scope }),
    },
  ];
}
