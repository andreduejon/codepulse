import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { type CopyPromptSettings, copyPromptSettingsIn, DEFAULT_COPY_PROMPTS } from "../../core/copy-prompts";
import type { ProviderDefinition } from "../../core/provider-set";
import {
  type CodepulseConfig,
  type ConfigInfo,
  hasRepoSettings,
  type KnownRepoInfo,
  knownReposIn,
  repoKeyIn,
  reportConfigWarnings,
  repoSettingsIn,
} from "../../core/settings/config";
import { storageRoot } from "../system/storage-path";

/** Default path to the global config file. */
export function defaultConfigPath(): string {
  return join(storageRoot("config"), "config.json");
}

/** The key `document` keeps `repoPath`'s settings under, the way this platform compares paths. */
export const repoKeyOf = (document: Record<string, unknown>, repoPath: string): string =>
  repoKeyIn(document, resolve(repoPath), process.platform === "win32");

/**
 * The file as last parsed, by its file, size and times: a switch reads it nine times. A write (ours renames a new file
 * over it) or an edit by hand or by another window changes those, so it is read again. Only reads use it: a write
 * reads the file itself, under the lock. The readers build their own values from it and change none of it.
 */
let lastRead: { globalPath: string; stamp: string; parsed: Record<string, unknown> } | null = null;

/**
 * Read and parse the raw config JSON from disk.
 * Returns the parsed object and the resolved path, or null if the file
 * doesn't exist or can't be parsed. Warnings are pushed to the provided array.
 */
export function readRawConfig(
  configPath: string | undefined,
  warnings: string[],
): { parsed: Record<string, unknown>; globalPath: string } | null {
  const globalPath = configPath ?? defaultConfigPath();
  if (!existsSync(globalPath)) return null;

  try {
    const stat = statSync(globalPath, { bigint: true });
    const stamp = `${stat.ino}:${stat.size}:${stat.mtimeNs}:${stat.ctimeNs}`;
    if (lastRead?.globalPath === globalPath && lastRead.stamp === stamp) return { parsed: lastRead.parsed, globalPath };
    const raw = readFileSync(globalPath, "utf-8");
    const parsed = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      warnings.push(`${globalPath} is not a valid config object, ignoring`);
      return null;
    }
    lastRead = { globalPath, stamp, parsed };
    return { parsed, globalPath };
  } catch (err) {
    warnings.push(`Failed to read ${globalPath}: ${err instanceof Error ? err.message : err}`);
    return null;
  }
}

/**
 * Resolve the global config file path and check whether it exists
 * and whether the current repo has overrides within it.
 *
 * @param repoPath - The repository directory path.
 * @param configPath - Override the global config path (used by tests).
 */
export function resolveConfigInfo(repoPath: string, configPath?: string): ConfigInfo {
  const globalPath = configPath ?? defaultConfigPath();
  const globalExists = existsSync(globalPath);
  const warnings: string[] = [];

  const document = globalExists ? readRawConfig(configPath, warnings)?.parsed : undefined;
  const hasRepoOverrides = !!document && hasRepoSettings(document, repoKeyOf(document, repoPath));

  return { globalPath, globalExists, hasRepoOverrides, warnings };
}

export function getRepoDisplayConfig(
  repoPath: string,
  configPath?: string,
): Pick<CodepulseConfig, "group" | "appName"> {
  const { config } = loadConfig(repoPath, configPath);
  return { group: config.group, appName: config.appName };
}

/** Several repositories' settings, read from the file once: as `loadConfig` gives each, its warnings left out. */
export function loadConfigs(
  repoPaths: readonly string[],
  configPath?: string,
  providers: readonly ProviderDefinition[] = [],
): Map<string, CodepulseConfig> {
  const warnings: string[] = [];
  const result = readRawConfig(configPath, warnings);
  return new Map(
    repoPaths.map(path => [
      path,
      result
        ? repoSettingsIn(result.parsed, repoKeyOf(result.parsed, path), result.globalPath, warnings, providers)
        : {},
    ]),
  );
}

/** Return all known repositories with optional display metadata from config. */
export function getKnownRepoInfos(configPath?: string): KnownRepoInfo[] {
  const warnings: string[] = [];
  const result = readRawConfig(configPath, warnings);
  if (!result) return [];

  return knownReposIn(result.parsed, result.globalPath, warnings);
}

/**
 * Load config from the global config file.
 *
 * Reads the repo-specific entry from `repos[absoluteRepoPath]` in the config
 * file. Global top-level fields are ignored — each repo gets its own settings,
 * and defaults are hardcoded in the app.
 *
 * @param repoPath - The repository directory (used to look up the repo entry).
 * @param configPath - Override the global config path (used by tests).
 * @param providers - The providers whose sections are read: the app's provider set.
 */

export function loadConfig(
  repoPath: string,
  configPath?: string,
  providers: readonly ProviderDefinition[] = [],
): { config: CodepulseConfig; warnings: string[] } {
  const warnings: string[] = [];
  const result = readRawConfig(configPath, warnings);
  if (!result) return { config: {}, warnings };

  return {
    config: repoSettingsIn(result.parsed, repoKeyOf(result.parsed, repoPath), result.globalPath, warnings, providers),
    warnings,
  };
}

/**
 * The prompts the copies as JSON carry, as a repository sees them: the file's top-level `copyPrompts`, and the
 * repository's own scope and set. What is wrong in them goes to Debug.
 */
export function loadCopyPrompts(repoPath: string, configPath?: string): CopyPromptSettings {
  const warnings: string[] = [];
  const result = readRawConfig(configPath, warnings);
  const prompts = result
    ? copyPromptSettingsIn(result.parsed, repoKeyOf(result.parsed, repoPath), result.globalPath, warnings)
    : DEFAULT_COPY_PROMPTS;
  reportConfigWarnings(warnings);
  return prompts;
}
