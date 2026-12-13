/**
 * Menu → Prompts: the prompt each copy as JSON carries for an LLM, one set for every repository. Copy chooses which
 * copy, from a list of every provider's; its rows below change that one's prompt.
 */
import {
  type CopyCommand,
  type CopyPromptSetting,
  type CopyPrompts,
  changedPrompts,
  promptEnabled,
  promptText,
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
  prompts: () => CopyPrompts;
  /** The copy chosen: its id. */
  chosen: () => string;
  choose: (id: string) => void;
  save: (next: CopyPrompts) => void;
}): SettingItem[] {
  const first = opts.copies[0];
  if (!first) return [{ kind: "header", label: "No provider copies as JSON", tone: "muted" }];
  const current = () => opts.copies.find(entry => entry.copy.id === opts.chosen()) ?? first;
  const change = (setting: CopyPromptSetting) => opts.save(changedPrompts(opts.prompts(), current().copy, setting));
  const isDefault = () => promptText(opts.prompts(), current().copy) === current().copy.prompt;
  return [
    { kind: "header", label: "Prompts", get: () => "for every repository" },
    {
      kind: "select",
      label: "Copy",
      explanation:
        "Which copy as JSON the rows below change. The copy carries its prompt as the JSON's first field, for the LLM it is pasted into.",
      options: opts.copies.map(entry => entry.name),
      get: () => current().name,
      set: name => {
        const entry = opts.copies.find(copy => copy.name === name);
        if (entry) opts.choose(entry.copy.id);
      },
    },
    {
      kind: "toggle",
      label: "Prompt in the copy",
      explanation: "Off: the copy is the JSON alone.",
      get: () => promptEnabled(opts.prompts(), current().copy),
      set: enabled => change({ enabled }),
    },
    {
      kind: "editable",
      label: "Prompt",
      explanation: "What the copy asks of the LLM it is pasted into. Empty: the copy is the JSON alone.",
      placeholder: "No prompt",
      lines: PROMPT_LINES,
      muted: () => !promptEnabled(opts.prompts(), current().copy),
      get: () => promptText(opts.prompts(), current().copy),
      set: text => change({ text }),
    },
    {
      kind: "action",
      label: "Reset to default",
      explanation: "The prompt codepulse comes with.",
      disabled: isDefault,
      run: () => change({ text: current().copy.prompt }),
    },
  ];
}
