/**
 * The prompt a copy as JSON carries for an LLM (`Copy run as JSON`, `Copy issues as JSON`): each provider declares its
 * copies with a default prompt (`copies` on its definition), and Menu → Prompts changes them. The prompts are one set
 * for every repository, unless a repository has its own (its scope `repository`). The prompt goes inside the copy, as
 * the JSON's first field, so the copy stays one JSON document.
 */

import { isRecord } from "./schema";

/** A copy as JSON a provider offers, and the prompt it carries unless the user changes it. */
export interface CopyCommand {
  /** Its key in a set's `prompts`: `github.run`. */
  id: string;
  /** Its row's label in the provider's tab: `Copy run as JSON`. */
  label: string;
  /** The prompt it carries by default. */
  prompt: string;
}

/** A set of prompts as the user changed it: off, or a copy's text. What isn't set is the default. */
export interface CopyPromptSet {
  enabled?: boolean;
  /** A copy's prompt, by its id. */
  prompts?: Readonly<Record<string, string>>;
}

/** Whose prompts the copies carry: the set for every repository, or the repository's own. */
export type PromptScope = "global" | "repository";
export const PROMPT_SCOPES: readonly PromptScope[] = ["global", "repository"];

/** The prompts as a repository sees them: its scope, the set for every repository and its own (none yet). */
export interface CopyPromptSettings {
  scope: PromptScope;
  global: CopyPromptSet;
  repository: CopyPromptSet | null;
}

/** What a write changes: the scope, a set, or both. */
export type CopyPromptChange = Partial<CopyPromptSettings>;

/** The section's key: at the top of the settings file for every repository, in a repository's own settings for its own. */
export const COPY_PROMPTS_KEY = "copyPrompts";
/** A repository's scope, in its own settings: `repository` when it has its own prompts. */
export const COPY_PROMPT_SCOPE_KEY = "copyPromptScope";

/** The set the copies carry: the repository's own in its scope (the global one's until it has one). */
export const promptsInUse = (settings: CopyPromptSettings): CopyPromptSet =>
  settings.scope === "repository" ? (settings.repository ?? settings.global) : settings.global;

/** Whether the copies carry a prompt: on unless turned off. */
export const promptsEnabled = (set: CopyPromptSet): boolean => set.enabled !== false;

/** The copy's prompt text: the user's, else the default. */
export const promptText = (set: CopyPromptSet, copy: CopyCommand): string => set.prompts?.[copy.id] ?? copy.prompt;

/** The prompt the copy carries, or null: turned off, or emptied. */
export function promptFor(set: CopyPromptSet, copy: CopyCommand): string | null {
  if (!promptsEnabled(set)) return null;
  const text = promptText(set, copy).trim();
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

/** The copy with its prompt, as the repository's settings have it. */
export const withCopyPrompt = (json: string, settings: CopyPromptSettings, copy: CopyCommand): string =>
  withPrompt(json, promptFor(promptsInUse(settings), copy));

/** The set with prompts turned on or off: on, the default, isn't kept. */
export function withEnabled(set: CopyPromptSet, enabled: boolean): CopyPromptSet {
  const { enabled: _old, ...rest } = set;
  return enabled ? rest : { ...rest, enabled: false };
}

/** The set with a copy's prompt changed: the default text isn't kept, so a later version's better default reaches it. */
export function withPromptText(set: CopyPromptSet, copy: CopyCommand, text: string): CopyPromptSet {
  const { [copy.id]: _old, ...others } = set.prompts ?? {};
  const prompts = text === copy.prompt ? others : { ...others, [copy.id]: text };
  const { prompts: _oldPrompts, ...rest } = set;
  return Object.keys(prompts).length === 0 ? rest : { ...rest, prompts };
}

/** A set as the settings file holds it, checked: what isn't one goes to `warnings`. */
function promptSetIn(raw: unknown, source: string, warnings: string[]): CopyPromptSet | null {
  if (raw === undefined) return null;
  if (!isRecord(raw)) {
    warnings.push(`${source}: ${COPY_PROMPTS_KEY} is not an object, ignoring`);
    return null;
  }
  const set: CopyPromptSet = {};
  if (typeof raw.enabled === "boolean") set.enabled = raw.enabled;
  else if (raw.enabled !== undefined) warnings.push(`${source}: ${COPY_PROMPTS_KEY}.enabled is not true or false`);
  if (isRecord(raw.prompts)) {
    const prompts: Record<string, string> = {};
    for (const [id, text] of Object.entries(raw.prompts)) {
      if (typeof text === "string") prompts[id] = text;
      else warnings.push(`${source}: ${COPY_PROMPTS_KEY}.prompts.${id} is not text`);
    }
    set.prompts = prompts;
  } else if (raw.prompts !== undefined) warnings.push(`${source}: ${COPY_PROMPTS_KEY}.prompts is not an object`);
  return set;
}

const repoEntry = (document: Record<string, unknown>, repoKey: string): Record<string, unknown> | null => {
  const repos = document.repos;
  const entry = isRecord(repos) ? repos[repoKey] : undefined;
  return isRecord(entry) ? entry : null;
};

/** The prompts as a repository sees them, from the settings file: what is wrong in them goes to `warnings`. */
export function copyPromptSettingsIn(
  document: Record<string, unknown>,
  repoKey: string,
  source: string,
  warnings: string[],
): CopyPromptSettings {
  const entry = repoEntry(document, repoKey);
  const scope = entry?.[COPY_PROMPT_SCOPE_KEY];
  if (scope !== undefined && !PROMPT_SCOPES.includes(scope as PromptScope))
    warnings.push(`${source} [repos]: ${COPY_PROMPT_SCOPE_KEY} is not global or repository, ignoring`);
  return {
    scope: scope === "repository" ? "repository" : "global",
    global: promptSetIn(document[COPY_PROMPTS_KEY], source, warnings) ?? {},
    repository: entry ? promptSetIn(entry[COPY_PROMPTS_KEY], `${source} [repos]`, warnings) : null,
  };
}

/**
 * The document with the change, the rest kept: the set for every repository at its top (gone when it changes
 * nothing), the repository's own scope and set in its settings (its set kept even when empty: its own defaults).
 */
export function withCopyPromptSettings(
  document: Record<string, unknown>,
  repoKey: string,
  change: CopyPromptChange,
): Record<string, unknown> {
  let result = document;
  if (change.global) {
    const { [COPY_PROMPTS_KEY]: _old, ...rest } = result;
    const kept = change.global.enabled === false || change.global.prompts !== undefined;
    result = kept ? { [COPY_PROMPTS_KEY]: change.global, ...rest } : rest;
  }
  if (change.scope || change.repository) {
    const entry: Record<string, unknown> = { ...(repoEntry(result, repoKey) ?? {}) };
    if (change.scope === "repository") entry[COPY_PROMPT_SCOPE_KEY] = "repository";
    else if (change.scope === "global") delete entry[COPY_PROMPT_SCOPE_KEY];
    if (change.repository) entry[COPY_PROMPTS_KEY] = change.repository;
    const repos = isRecord(result.repos) ? result.repos : {};
    result = { ...result, repos: { ...repos, [repoKey]: entry } };
  }
  return result;
}
