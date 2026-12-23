import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { debugError } from "../../core/banner";
import {
  applyPromptChange,
  type CopyPromptChange,
  copyPromptSettingsIn,
  withCopyPromptSettings,
} from "../../core/copy-prompts";
import type { ProviderDefinition } from "../../core/provider-set";
import {
  type CodepulseConfig,
  missingDefaults,
  repoEntryIn,
  withoutRepoSettings,
  withRepoSettings,
} from "../../core/settings/config";
import { replaceFile, withFileLock } from "../file-lock";
import { defaultConfigPath, loadConfig, readRawConfig, repoKeyOf } from "./config";

/**
 * Backfill missing config keys for the current repo on startup.
 *
 * Reads the current repo entry, deep-merges with defaults writing back
 * **only the keys that are missing** — never overwrites existing values.
 * Other repos and other keys are left untouched.
 *
 * @param repoPath - The repository directory (absolute path).
 * @param configPath - Override the global config path (used by tests).
 */
export function backfillRepoConfig(
  repoPath: string,
  configPath?: string,
  providers: readonly ProviderDefinition[] = [],
): void {
  // Checked against the file's own entry too: a default it holds that reads as unset (OpenShift's `"serverUrl": ""`)
  // is no reason to take the lock at every start and switch.
  const document = readRawConfig(configPath, [])?.parsed ?? {};
  const written = repoEntryIn(document, repoKeyOf(document, repoPath));
  if (!missingDefaults(loadConfig(repoPath, configPath, providers).config, providers, written)) return;
  // What is missing is worked out again under the lock: a key another window saved meanwhile is not set back.
  updateConfigFile(configPath, existing => {
    const key = repoKeyOf(existing, repoPath);
    const missing = missingDefaults(
      loadConfig(repoPath, configPath, providers).config,
      providers,
      repoEntryIn(existing, key),
    );
    return missing ? withRepoSettings(existing, key, missing) : existing;
  });
}

/**
 * Write config to the platform's per-user global config file.
 *
 * Always writes under `repos[repoPath]`, the rest of the file (`copyPrompts`) kept.
 *
 * @param config - The config fields to write.
 * @param repoPath - The absolute repo path used as the key under `repos`.
 * @param configPath - Override the global config path (used by tests).
 *
 * Reads the existing file first to preserve other repo entries.
 * Creates parent directories as needed. Returns `true` on success, `false` on failure.
 */
export function writeConfig(config: CodepulseConfig, repoPath: string, configPath?: string): boolean {
  return updateConfigFile(configPath, existing => withRepoSettings(existing, repoKeyOf(existing, repoPath), config));
}

/**
 * Makes one change to the prompts the copies as JSON carry: a repository's scope, or the set of its scope (the file's
 * top-level `copyPrompts`, or its own). The rest of the file is kept.
 */
export function writeCopyPrompts(repoPath: string, change: CopyPromptChange, configPath?: string): boolean {
  // The change applies to the file as it is now: what another window or a hand edit changed since is kept.
  return updateConfigFile(configPath, existing => {
    const repoKey = repoKeyOf(existing, repoPath);
    return withCopyPromptSettings(
      existing,
      repoKey,
      applyPromptChange(copyPromptSettingsIn(existing, repoKey, "", []), change),
    );
  });
}

/**
 * Reads the file, changes it with `change`, and writes it back. Unparseable or non-object content throws: never
 * replace a file we cannot understand. Creates parent directories as needed. False when it couldn't be written.
 */
function updateConfigFile(
  configPath: string | undefined,
  change: (existing: Record<string, unknown>) => Record<string, unknown>,
): boolean {
  const globalPath = configPath ?? defaultConfigPath();

  try {
    // Create parent directories if needed: the user's own, as the cache's are (it names servers and token commands).
    const dir = dirname(globalPath);
    if (!existsSync(dir)) {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
    }

    // The link resolved under the lock: on Windows that opens the file, which another window's rename onto it refuses.
    withFileLock(globalPath, () => {
      const file = realFile(globalPath);
      let existing: Record<string, unknown> = {};
      if (existsSync(file)) {
        const parsed = JSON.parse(readFileSync(file, "utf-8"));
        if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
          throw new Error("existing file is not a JSON object");
        }
        existing = parsed;
      }
      const next = change(existing);
      // Nothing to change (another window backfilled meanwhile): the file stays as it is.
      if (next !== existing) writeJsonAtomic(file, next);
    });
    return true;
  } catch (err) {
    debugError("Settings", `failed to write config to ${globalPath}: ${err instanceof Error ? err.message : err}`);
    return false;
  }
}

/**
 * Write via temp file + rename so a crash mid-write never leaves a truncated config. Readable by the user only, as the
 * cache is: it names servers, usernames and token commands (never a token).
 */
function writeJsonAtomic(path: string, value: unknown): void {
  const tmp = `${path}.${process.pid}.tmp`;
  try {
    writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf-8", mode: 0o600 });
    replaceFile(tmp, path);
  } catch (err) {
    rmSync(tmp, { force: true });
    throw err;
  }
}

/** Remove one saved repo entry from the global config file. */
export function removeRepoConfig(repoPath: string, configPath?: string): boolean {
  const globalPath = configPath ?? defaultConfigPath();

  try {
    if (!existsSync(globalPath)) return true;

    withFileLock(globalPath, () => {
      const file = realFile(globalPath);
      const raw = readFileSync(file, "utf-8");
      const parsed = JSON.parse(raw);
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return;

      const merged = withoutRepoSettings(parsed, repoKeyOf(parsed, repoPath));
      if (merged !== parsed) writeJsonAtomic(file, merged);
    });
    return true;
  } catch (err) {
    debugError("Settings", `failed to update config at ${globalPath}: ${err instanceof Error ? err.message : err}`);
    return false;
  }
}

/** The file a link points to: written there, the link stays a link (dotfiles kept in a repository of their own). */
function realFile(path: string): string {
  if (existsSync(path)) return realpathSync(path);
  // A link to a missing file: a file written in its place would end the link.
  if (lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error(`${path} links to a missing file`);
  return path;
}
