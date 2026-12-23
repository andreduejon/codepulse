/**
 * `codepulse scan`: Snyk scans of branch tips into the cache the app reads, without a screen (for cron, launchd or Task
 * Scheduler). The entries start it before anything of the terminal front end loads: it imports no OpenTUI and no Solid.
 * It reads the settings and writes none, and shares the cache with a codepulse open on the same repository.
 */

import { closeProviderCaches } from "../adapters/cache/sha-sqlite-cache";
import { gitCli } from "../adapters/git/git-cli";
import { fileSettings } from "../adapters/settings/settings-file";
import { snykAdapters } from "../adapters/snyk/adapters";
import { githubProvider } from "../core/github/definition";
import { jenkinsProvider } from "../core/jenkins/definition";
import { openShiftProvider } from "../core/openshift/definition";
import type { ProviderDefinition } from "../core/provider-set";
import { providerSettings } from "../core/settings/config";
import { type SettingsOwner, type SettingsSection, tokenVariableOf } from "../core/settings/provider-section";
import { snykProvider } from "../core/snyk/definition";
import { hasScans, runScanCommand, SCAN_FAILED, scanRepositories } from "../core/snyk/scan-command";
import type { SnykSettings } from "../core/snyk/service";
import { sonarProvider } from "../core/sonar/definition";
import { printScanHelp } from "./help";
import { parseScanArgs } from "./parse-args";

/**
 * The built-in providers' definitions, without their terminal modules (src/providers.ts imports those): their settings
 * are read for every token variable a scan's tools run without. A test checks the list is src/providers.ts's.
 */
export const SCAN_PROVIDERS: readonly ProviderDefinition[] = [
  githubProvider,
  jenkinsProvider,
  openShiftProvider,
  snykProvider,
  sonarProvider,
];

/** A provider's section with its defaults filled in, as the app resolves it. */
const resolved = <Settings extends SettingsSection>(
  definition: SettingsOwner<Settings>,
  config: Parameters<typeof providerSettings>[0],
): Settings => ({ ...definition.settings.defaults, ...providerSettings(config, definition) });

const print = (line: string) => console.log(line);

/** Runs `codepulse scan` with the arguments after `scan`: its exit code, 2 for what nothing caught (not 1: findings). */
export async function scanCommand(args: readonly string[]): Promise<number> {
  try {
    return await scan(args);
  } catch (error) {
    console.error(`codepulse scan failed: ${error instanceof Error ? error.message : String(error)}`);
    return SCAN_FAILED;
  }
}

async function scan(args: readonly string[]): Promise<number> {
  const parsed = parseScanArgs(args);
  if (parsed.kind === "help") {
    printScanHelp();
    return 0;
  }
  if (parsed.kind === "error") {
    console.error(parsed.message);
    printScanHelp(console.error);
    return SCAN_FAILED;
  }
  const git = gitCli();
  const file = fileSettings(SCAN_PROVIDERS);
  // One for every repository: a token command they share runs once.
  const snyk = snykAdapters();
  const warned = new Set<string>();
  const settingsOf = (repoPath: string) => {
    const { config, warnings } = file.load(repoPath);
    // The settings every repository shares warn once.
    for (const warning of warnings) if (!warned.has(warning)) console.error(warning);
    for (const warning of warnings) warned.add(warning);
    return { config, settings: resolved<SnykSettings>(snykProvider as SettingsOwner<SnykSettings>, config) };
  };
  const scanRepository = async (path: string, printError: (line: string) => void): Promise<number> => {
    const repoPath = await git.getRepoRoot(path);
    if (!repoPath) {
      printError(`${path} isn't a Git repository.`);
      return SCAN_FAILED;
    }
    const { config, settings } = settingsOf(repoPath);
    return runScanCommand(
      {
        settings,
        token: snyk.token,
        withheld: SCAN_PROVIDERS.flatMap(definition => tokenVariableOf(resolved(definition, config)) ?? []),
        branches: () => git.getBranches(repoPath),
        fetch: () => git.fetchRemote(repoPath),
        // Strict, as the app's reads of the tips: a cache that can't be read is no reason to scan.
        readCache: sha => snyk.readCache(repoPath, sha, { maxCachedScans: settings.maxCachedScans, strict: true }),
        scan: options => snyk.scan({ ...options, repoPath, maxCachedScans: settings.maxCachedScans }),
        print,
        now: () => Date.now(),
      },
      { branches: parsed.branches, fetch: parsed.fetch },
    );
  };
  const paths = parsed.all
    ? file
        .knownRepos()
        .map(repo => repo.path)
        .filter(path => hasScans(settingsOf(path).settings, parsed.branches))
    : parsed.repoPaths;
  if (paths.length === 0) {
    console.error("No repository to scan. Turn Snyk on in Menu → Providers, and add Branches there or name --branch.");
    return SCAN_FAILED;
  }
  try {
    return !parsed.all && paths.length === 1
      ? await scanRepository(paths[0] as string, console.error)
      : await scanRepositories(paths, path => scanRepository(path, print), print);
  } finally {
    closeProviderCaches();
  }
}
