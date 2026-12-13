/**
 * The prompt a copy as JSON carries for an LLM (`Copy run as JSON`, `Copy issues as JSON`): each provider declares its
 * copies with a default prompt (`copies` on its definition), and Menu → Prompts changes them for every repository. The
 * prompt goes inside the copy, as the JSON's first field, so the copy stays one JSON document.
 */

import { isRecord } from "./schema";

/** A copy as JSON a provider offers, and the prompt it carries unless the user changes it. */
export interface CopyCommand {
  /** Its key in the settings file's `copyPrompts`: `github.run`. */
  id: string;
  /** Its row's label in the provider's tab: `Copy run as JSON`. */
  label: string;
  /** The prompt it carries by default. */
  prompt: string;
}

/** What the user changed of a copy's prompt: off, or another text. What isn't set is the default. */
export interface CopyPromptSetting {
  enabled?: boolean;
  text?: string;
}

/** The settings file's `copyPrompts`, by the copy's id. */
export type CopyPrompts = Readonly<Record<string, CopyPromptSetting>>;

/** The section's key at the top of the settings file: one set for every repository. */
export const COPY_PROMPTS_KEY = "copyPrompts";

/** Whether the copy carries a prompt: on unless turned off. */
export const promptEnabled = (prompts: CopyPrompts, copy: CopyCommand): boolean => prompts[copy.id]?.enabled !== false;

/** The copy's prompt text: the user's, else the default. */
export const promptText = (prompts: CopyPrompts, copy: CopyCommand): string => prompts[copy.id]?.text ?? copy.prompt;

/** The prompt the copy carries, or null: turned off, or emptied. */
export function promptFor(prompts: CopyPrompts, copy: CopyCommand): string | null {
  if (!promptEnabled(prompts, copy)) return null;
  const text = promptText(prompts, copy).trim();
  return text === "" ? null : text;
}

/**
 * The copy's JSON with the prompt as its first field (`"prompt": "…"`), indented as the rest. A copy that isn't a JSON
 * object (an empty copy) stays as it is.
 */
export function withPrompt(json: string, prompt: string | null): string {
  if (prompt === null || !json.startsWith("{\n")) return json;
  return `{\n  "prompt": ${JSON.stringify(prompt)},\n${json.slice(2)}`;
}

/** The copy with its prompt, as the user set it. */
export const withCopyPrompt = (json: string, prompts: CopyPrompts, copy: CopyCommand): string =>
  withPrompt(json, promptFor(prompts, copy));

/** The section as the settings file holds it, checked: what isn't a copy's setting goes to `warnings`. */
export function copyPromptsIn(document: Record<string, unknown>, source: string, warnings: string[]): CopyPrompts {
  const section = document[COPY_PROMPTS_KEY];
  if (section === undefined) return {};
  if (!isRecord(section)) {
    warnings.push(`${source}: ${COPY_PROMPTS_KEY} is not an object, ignoring`);
    return {};
  }
  const prompts: Record<string, CopyPromptSetting> = {};
  for (const [id, raw] of Object.entries(section)) {
    if (!isRecord(raw)) {
      warnings.push(`${source}: ${COPY_PROMPTS_KEY}.${id} is not an object, ignoring`);
      continue;
    }
    const setting: CopyPromptSetting = {};
    if (typeof raw.enabled === "boolean") setting.enabled = raw.enabled;
    else if (raw.enabled !== undefined)
      warnings.push(`${source}: ${COPY_PROMPTS_KEY}.${id}.enabled is not true or false`);
    if (typeof raw.text === "string") setting.text = raw.text;
    else if (raw.text !== undefined) warnings.push(`${source}: ${COPY_PROMPTS_KEY}.${id}.text is not text`);
    prompts[id] = setting;
  }
  return prompts;
}

/** The document with this section, the repositories' settings kept. An empty section leaves the file. */
export function withCopyPrompts(document: Record<string, unknown>, prompts: CopyPrompts): Record<string, unknown> {
  const { [COPY_PROMPTS_KEY]: _old, ...rest } = document;
  const kept = Object.fromEntries(
    Object.entries(prompts).filter(([, setting]) => setting.enabled !== undefined || setting.text !== undefined),
  );
  return Object.keys(kept).length === 0 ? rest : { [COPY_PROMPTS_KEY]: kept, ...rest };
}

/**
 * The prompts with one copy's changed. What equals the default (on, the default text) isn't kept, so a later version's
 * better default reaches it.
 */
export function changedPrompts(
  prompts: CopyPrompts,
  copy: CopyCommand,
  change: CopyPromptSetting,
): Record<string, CopyPromptSetting> {
  const merged = { ...prompts[copy.id], ...change };
  const setting: CopyPromptSetting = {};
  if (merged.enabled === false) setting.enabled = false;
  if (merged.text !== undefined && merged.text !== copy.prompt) setting.text = merged.text;
  const { [copy.id]: _old, ...others } = prompts;
  return Object.keys(setting).length === 0 ? others : { ...others, [copy.id]: setting };
}
