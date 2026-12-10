import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { ProviderDefinition } from "../../core/provider-set";
import {
  type CodepulseConfig,
  type ConfigInfo,
  hasRepoSettings,
  type KnownRepoInfo,
  knownReposIn,
  repoSettingsIn,
} from "../../core/settings/config";
import { storageRoot } from "../system/storage-path";

export function defaultConfigPath(): string {
  return join(storageRoot("config"), "config.json");
}

function readRawConfig(
  configPath: string | undefined,
  warnings: string[],
): { parsed: Record<string, unknown>; globalPath: string } | null {
  const globalPath = configPath ?? defaultConfigPath();
  if (!existsSync(globalPath)) return null;

  try {
    const raw = readFileSync(globalPath, "utf-8");
    const parsed = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
      warnings.push(`${globalPath} is not a valid config object, ignoring`);
      return null;
    }
    return { parsed, globalPath };
  } catch (err) {
    warnings.push(`Failed to read ${globalPath}: ${err instanceof Error ? err.message : err}`);
    return null;
  }
}

export function resolveConfigInfo(repoPath: string, configPath?: string): ConfigInfo {
  const globalPath = configPath ?? defaultConfigPath();
  const globalExists = existsSync(globalPath);
  const warnings: string[] = [];

  const document = globalExists ? readRawConfig(configPath, warnings)?.parsed : undefined;
  const hasRepoOverrides = !!document && hasRepoSettings(document, resolve(repoPath));

  return { globalPath, globalExists, hasRepoOverrides, warnings };
}

export function getRepoDisplayConfig(
  repoPath: string,
  configPath?: string,
): Pick<CodepulseConfig, "group" | "appName"> {
  const { config } = loadConfig(repoPath, configPath);
  return { group: config.group, appName: config.appName };
}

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
      result ? repoSettingsIn(result.parsed, resolve(path), result.globalPath, warnings, providers) : {},
    ]),
  );
}

export function getKnownRepoInfos(configPath?: string): KnownRepoInfo[] {
  const warnings: string[] = [];
  const result = readRawConfig(configPath, warnings);
  if (!result) return [];

  return knownReposIn(result.parsed, result.globalPath, warnings);
}

export function loadConfig(
  repoPath: string,
  configPath?: string,
  providers: readonly ProviderDefinition[] = [],
): { config: CodepulseConfig; warnings: string[] } {
  const warnings: string[] = [];
  const result = readRawConfig(configPath, warnings);
  if (!result) return { config: {}, warnings };

  return {
    config: repoSettingsIn(result.parsed, resolve(repoPath), result.globalPath, warnings, providers),
    warnings,
  };
}
