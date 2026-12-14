/**
 * The prompt a copy as JSON carries for an AI assistant (`Copy run as JSON`, `Copy issues as JSON`): each provider declares its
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

/** The most characters a prompt takes in the Menu's editor. One loaded longer (a settings file edited by hand) stays. */
export const PROMPT_MAX_LENGTH = 1000;

const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });

/** A prompt's characters as the counter counts them: what shows as one (an emoji, a flag, `é` written in two) is one. */
export const promptLength = (text: string): number => {
  let count = 0;
  for (const _ of graphemes.segment(text)) count++;
  return count;
};

/**
 * What of `text` fits in `room` characters: its start, never a character cut in two. Inserting it into a prompt of
 * `length` characters keeps it to `max`, a prompt already longer taking nothing more.
 */
export function fittingInsert(text: string, length: number, max: number = PROMPT_MAX_LENGTH): string {
  const room = max - length;
  if (room <= 0) return "";
  let kept = 0;
  let end = 0;
  for (const { segment } of graphemes.segment(text)) {
    if (kept === room) break;
    kept++;
    end += segment.length;
  }
  return text.slice(0, end);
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

/**
 * One change the Menu makes: the scope, or in the set of the scope, prompts on or off or one copy's prompt. A change,
 * not the whole set, so it applies to the settings as they are when it is written (another window's change kept). A
 * set's change names the scope the Menu showed (`in`): another window having switched the scope since, it still goes
 * to the set the user changed.
 */
export type CopyPromptChange =
  | { kind: "scope"; scope: PromptScope }
  | { kind: "enabled"; enabled: boolean; in?: PromptScope }
  | { kind: "text"; copy: CopyCommand; text: string; in?: PromptScope };

/** No prompts changed anywhere: every copy carries its default. */
export const DEFAULT_COPY_PROMPTS: CopyPromptSettings = Object.freeze({
  scope: "global",
  global: {},
  repository: null,
});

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

/**
 * The set with a copy's prompt changed, its ends trimmed and its line ends `\n` (a paste from Windows): the default
 * text isn't kept, so a later version's better default reaches it.
 */
export function withPromptText(set: CopyPromptSet, copy: CopyCommand, text: string): CopyPromptSet {
  const clean = text.replace(/\r\n?/g, "\n").trim();
  const { [copy.id]: _old, ...others } = set.prompts ?? {};
  const prompts = clean === copy.prompt ? others : { ...others, [copy.id]: clean };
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
      if (typeof text === "string") {
        prompts[id] = text;
        if (promptLength(text) > PROMPT_MAX_LENGTH)
          warnings.push(
            `${source}: ${COPY_PROMPTS_KEY}.prompts.${id} is longer than ${PROMPT_MAX_LENGTH} characters, kept`,
          );
      } else warnings.push(`${source}: ${COPY_PROMPTS_KEY}.prompts.${id} is not text`);
    }
    if (Object.keys(prompts).length > 0) set.prompts = prompts;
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

/** The settings with the change: a set's change goes to the set of the scope, a repository's own starting as the global. */
export function applyPromptChange(settings: CopyPromptSettings, change: CopyPromptChange): CopyPromptSettings {
  if (change.kind === "scope")
    return {
      ...settings,
      scope: change.scope,
      // The repository's own set, the first time: the global one, to change from there.
      repository: change.scope === "repository" ? (settings.repository ?? settings.global) : settings.repository,
    };
  const scope = change.in ?? settings.scope;
  const set = scope === "repository" ? (settings.repository ?? settings.global) : settings.global;
  const next =
    change.kind === "enabled" ? withEnabled(set, change.enabled) : withPromptText(set, change.copy, change.text);
  return scope === "repository" ? { ...settings, repository: next } : { ...settings, global: next };
}

/** Whether a set changes anything: one that doesn't leaves the file. */
const changesSomething = (set: CopyPromptSet): boolean =>
  set.enabled === false || Object.keys(set.prompts ?? {}).length > 0;

/**
 * The document with the repository's prompt settings, the rest kept: the set for every repository at its top (gone
 * when it changes nothing), the repository's scope and own set in its settings (its own set kept even when empty: its
 * own defaults). A repository without settings gets none for the global scope alone.
 */
export function withCopyPromptSettings(
  document: Record<string, unknown>,
  repoKey: string,
  settings: CopyPromptSettings,
): Record<string, unknown> {
  const { [COPY_PROMPTS_KEY]: _old, ...rest } = document;
  let result: Record<string, unknown> = changesSomething(settings.global)
    ? { [COPY_PROMPTS_KEY]: settings.global, ...rest }
    : rest;
  const existing = repoEntry(result, repoKey);
  if (!existing && settings.scope === "global" && !settings.repository) return result;
  const entry: Record<string, unknown> = { ...(existing ?? {}) };
  if (settings.scope === "repository") entry[COPY_PROMPT_SCOPE_KEY] = "repository";
  else delete entry[COPY_PROMPT_SCOPE_KEY];
  if (settings.repository) entry[COPY_PROMPTS_KEY] = settings.repository;
  const repos = isRecord(result.repos) ? result.repos : {};
  result = { ...result, repos: { ...repos, [repoKey]: entry } };
  return result;
}

/** A repository's settings hold more than its prompts: the prompts alone don't make it a known repository. */
export const PROMPT_ONLY_KEYS: readonly string[] = [COPY_PROMPTS_KEY, COPY_PROMPT_SCOPE_KEY];
