import { afterEach, describe, expect, spyOn, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import {
  getKnownRepoInfos,
  loadConfig,
  loadConfigs,
  loadCopyPrompts,
  resolveConfigInfo,
} from "../src/adapters/settings/config";
import {
  backfillRepoConfig,
  removeRepoConfig,
  writeConfig,
  writeCopyPrompts,
} from "../src/adapters/settings/config-write";
import { clearDebugEvents, getDebugEvents } from "../src/core/debug-events";
import { GITHUB_RUN_COPY } from "../src/core/github/copies";
import { JENKINS_BUILD_COPY } from "../src/core/jenkins/copies";
import { PROVIDER_CACHE_LIMIT_OPTIONS } from "../src/core/provider-settings";
import {
  type CodepulseConfig,
  DEFAULT_AUTO_REFRESH_INTERVAL,
  DEFAULT_MAX_COUNT,
  defaultConfig,
  mergeOptions,
  reportConfigWarnings,
  startViewFor,
} from "../src/core/settings/config";
import { removeFolder } from "../src/testing/remove-folder";
import { BUILT_IN_PROVIDERS } from "./test-helpers";

/** The built-in providers: the settings read and backfill their sections. */
const PROVIDERS = BUILT_IN_PROVIDERS.definitions;

// A folder of its own: two runs started in the same millisecond (two checkouts) would share a name.
const TEST_ROOT = mkdtempSync(join(tmpdir(), "codepulse-config-test-"));

function makeTempDir(name: string): string {
  const dir = join(TEST_ROOT, name);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function makeTempConfig(name: string, content: unknown): string {
  const dir = makeTempDir(name);
  const path = join(dir, "config.json");
  writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content, null, 2));
  return path;
}

/** Helper: create a config with settings under repos[repoPath]. */
function makeRepoConfig(name: string, repoPath: string, repoConfig: Record<string, unknown>): string {
  return makeTempConfig(name, {
    repos: { [resolve(repoPath)]: repoConfig },
  });
}

afterEach(async () => {
  await removeFolder(TEST_ROOT);
});

describe("provider defaults", () => {
  test("disables all remote providers for new configs", () => {
    const providers = defaultConfig(PROVIDERS).providers;
    expect(providers.github?.enabled).toBe(false);
    expect(providers.jenkins?.enabled).toBe(false);
    expect(providers.openshift?.enabled).toBe(false);
    expect(providers.github?.cacheLimit).toBe(200);
    expect(providers.jenkins?.cacheLimit).toBe(200);
    expect(providers.openshift?.cacheLimit).toBe(200);
    expect(providers.snyk).toEqual({
      enabled: false,
      tokenEnvVar: "SNYK_TOKEN",
      autoScanBranches: [],
      scanLatestTag: false,
      maxCachedScans: 200,
      staleAfterDays: 7,
      rescanStale: true,
    });
  });

  test("backfill preserves explicit provider enabled values", () => {
    const repoPath = "/tmp/repo";
    const configPath = makeRepoConfig("provider-enabled-preserved", repoPath, {
      providers: {
        github: { enabled: true },
        jenkins: { enabled: true },
        openshift: { enabled: true },
        snyk: { enabled: true },
      },
    });

    backfillRepoConfig(repoPath, configPath, PROVIDERS);

    const providers = loadConfig(repoPath, configPath, PROVIDERS).config.providers;
    expect(providers?.github?.cacheLimit).toBe(200);
    expect(providers?.jenkins?.cacheLimit).toBe(200);
    expect(providers?.openshift?.cacheLimit).toBe(200);
    expect(providers?.github?.enabled).toBe(true);
    expect(providers?.jenkins?.enabled).toBe(true);
    expect(providers?.openshift?.enabled).toBe(true);
    expect(providers?.snyk).toEqual({
      enabled: true,
      tokenEnvVar: "SNYK_TOKEN",
      autoScanBranches: [],
      scanLatestTag: false,
      maxCachedScans: 200,
      staleAfterDays: 7,
      rescanStale: true,
    });
  });
});

describe("loadConfig", () => {
  test("round-trips every cache limit for all providers without widening fetch limits", () => {
    const repoPath = "/tmp/repo";
    for (const limit of PROVIDER_CACHE_LIMIT_OPTIONS) {
      const configPath = makeRepoConfig(`cache-limits-roundtrip-${limit}`, repoPath, {});
      const providers: CodepulseConfig["providers"] = {
        github: { cacheLimit: limit, fetchDepth: 10 },
        jenkins: { cacheLimit: limit, fetchDepth: 20, graphBuildLimit: 50 },
        openshift: { cacheLimit: limit, fetchDepth: 50 },
        snyk: { maxCachedScans: limit },
      };
      expect(writeConfig({ providers }, repoPath, configPath)).toBe(true);
      const { config, warnings } = loadConfig(repoPath, configPath, PROVIDERS);
      expect(config.providers).toEqual(providers);
      expect(warnings).toEqual([]);
      backfillRepoConfig(repoPath, configPath, PROVIDERS);
      const backfilled = loadConfig(repoPath, configPath, PROVIDERS).config.providers;
      expect(backfilled?.github?.cacheLimit).toBe(limit);
      expect(backfilled?.jenkins?.cacheLimit).toBe(limit);
      expect(backfilled?.openshift?.cacheLimit).toBe(limit);
      expect(backfilled?.snyk?.maxCachedScans).toBe(limit);
    }
  });

  test("rejects larger cache choices for fetchDepth and legacy graphBuildLimit", () => {
    const repoPath = "/tmp/repo";
    for (const limit of [100, 200, 500] as const) {
      const configPath = makeRepoConfig(`fetch-limit-${limit}`, repoPath, {
        providers: {
          github: { cacheLimit: limit, fetchDepth: limit },
          jenkins: { cacheLimit: limit, fetchDepth: limit, graphBuildLimit: limit },
          openshift: { cacheLimit: limit, fetchDepth: limit },
          snyk: { maxCachedScans: limit },
        },
      });
      const { config, warnings } = loadConfig(repoPath, configPath, PROVIDERS);
      expect(config.providers).toEqual({
        github: { cacheLimit: limit },
        jenkins: { cacheLimit: limit },
        openshift: { cacheLimit: limit },
        snyk: { maxCachedScans: limit },
      });
      expect(warnings).toHaveLength(4);
      for (const field of [
        "github.fetchDepth",
        "jenkins.fetchDepth",
        "jenkins.graphBuildLimit",
        "openshift.fetchDepth",
      ]) {
        expect(warnings).toContain(`${configPath} [repos]: "providers.${field}" must be one of 10, 20, 50, ignoring`);
      }
    }
  });

  test("rejects invalid cache limits with cache-specific options in warnings", () => {
    const repoPath = "/tmp/repo";
    for (const limit of [0, 30, 501, 2000, "100"]) {
      const configPath = makeRepoConfig(`invalid-cache-limit-${limit}`, repoPath, {
        providers: {
          github: { cacheLimit: limit },
          jenkins: { cacheLimit: limit },
          openshift: { cacheLimit: limit },
          snyk: { maxCachedScans: limit },
        },
      });
      const { config, warnings } = loadConfig(repoPath, configPath, PROVIDERS);
      expect(config.providers).toEqual({ github: {}, jenkins: {}, openshift: {}, snyk: {} });
      expect(warnings).toHaveLength(4);
      for (const field of ["github.cacheLimit", "jenkins.cacheLimit", "openshift.cacheLimit", "snyk.maxCachedScans"]) {
        expect(warnings).toContain(
          `${configPath} [repos]: "providers.${field}" must be one of 50, 100, 200, 500, 1000, ignoring`,
        );
      }
    }
  });

  test("returns empty object when config file does not exist", () => {
    const configPath = join(makeTempDir("no-config"), "config.json");
    const { config: result } = loadConfig("/tmp/repo", configPath, PROVIDERS);
    expect(result).toEqual({});
  });

  test("reads the file again once it changed: edited by hand, replaced by another window, written by codepulse", () => {
    const repo = resolve("/tmp/repo");
    const configPath = makeRepoConfig("changed-between-reads", repo, { appName: "aaaa" });
    expect(loadConfig(repo, configPath, PROVIDERS).config.appName).toBe("aaaa");
    // In place, the same size: an editor saving a moment later.
    writeFileSync(configPath, readFileSync(configPath, "utf-8").replace("aaaa", "bbbb"));
    const later = new Date(statSync(configPath).mtimeMs + 1000);
    utimesSync(configPath, later, later);
    expect(loadConfig(repo, configPath, PROVIDERS).config.appName).toBe("bbbb");
    // Another window renames a new file over it.
    writeFileSync(`${configPath}.tmp`, JSON.stringify({ repos: { [repo]: { appName: "cccc" } } }));
    renameSync(`${configPath}.tmp`, configPath);
    expect(getKnownRepoInfos(configPath)).toEqual([{ path: repo, appName: "cccc" }]);
    expect(writeConfig({ appName: "dddd" }, repo, configPath)).toBe(true);
    expect(loadConfig(repo, configPath, PROVIDERS).config.appName).toBe("dddd");
    // Gone: nothing kept.
    rmSync(configPath);
    expect(loadConfig(repo, configPath, PROVIDERS).config).toEqual({});
  });

  test("ignores global top-level fields (repo-only mode)", () => {
    const configPath = makeTempConfig("global-fields", { theme: "gruvbox", pageSize: 100 });
    const { config: result } = loadConfig("/tmp/repo", configPath, PROVIDERS);
    // Global top-level fields are ignored — only repos[path] entries are read
    expect(result).toEqual({});
  });

  test("loads repo-specific config fields", () => {
    const repoPath = "/tmp/repo";
    const configPath = makeRepoConfig("repo-fields", repoPath, {
      group: "platform",
      appName: "API Gateway",
      theme: "gruvbox",
      pageSize: 100,
    });
    const { config: result } = loadConfig(repoPath, configPath, PROVIDERS);
    expect(result.group).toBe("platform");
    expect(result.appName).toBe("API Gateway");
    expect(result.theme).toBe("gruvbox");
    expect(result.pageSize).toBe(100);
  });

  test("trims optional repo grouping fields", () => {
    const repoPath = "/tmp/repo";
    const configPath = makeRepoConfig("repo-group-trim", repoPath, {
      group: "  e-ant  ",
      appName: "  e/ant Frontend  ",
    });
    const { config: result } = loadConfig(repoPath, configPath, PROVIDERS);
    expect(result.group).toBe("e-ant");
    expect(result.appName).toBe("e/ant Frontend");
  });

  test("treats blank repo grouping fields as unset", () => {
    const repoPath = "/tmp/repo";
    const configPath = makeRepoConfig("repo-group-blank", repoPath, {
      group: "   ",
      appName: "",
    });
    const { config: result } = loadConfig(repoPath, configPath, PROVIDERS);
    expect(result.group).toBeUndefined();
    expect(result.appName).toBeUndefined();
  });

  test("drops oversized repo grouping fields with warnings", () => {
    const repoPath = "/tmp/repo";
    const configPath = makeRepoConfig("repo-group-oversized", repoPath, {
      group: "g".repeat(65),
      appName: "a".repeat(65),
    });
    const { config: result, warnings } = loadConfig(repoPath, configPath, PROVIDERS);
    expect(result.group).toBeUndefined();
    expect(result.appName).toBeUndefined();
    expect(warnings.some(w => w.includes('"group"'))).toBe(true);
    expect(warnings.some(w => w.includes('"appName"'))).toBe(true);
  });

  test("loads trusted enterprise host from repo config", () => {
    const repoPath = "/tmp/repo";
    const configPath = makeRepoConfig("github-enterprise-host", repoPath, {
      providers: { github: { trustedEnterpriseHost: "ghe.example.com" } },
    });
    const { config: result } = loadConfig(repoPath, configPath, PROVIDERS);
    expect(result.providers?.github?.trustedEnterpriseHost).toBe("ghe.example.com");
  });

  test("loads Jenkins job URLs", () => {
    const repoPath = "/tmp/repo";
    const configPath = makeRepoConfig("jenkins-job-kinds", repoPath, {
      providers: {
        jenkins: {
          jobs: [
            { url: "https://jenkins.example.com/job/direct" },
            { url: "https://jenkins.example.com/job/service", label: "Service" },
          ],
        },
      },
    });
    const { config: result } = loadConfig(repoPath, configPath, PROVIDERS);
    expect(result.providers?.jenkins?.jobs).toEqual([
      { url: "https://jenkins.example.com/job/direct" },
      { url: "https://jenkins.example.com/job/service", label: "Service" },
    ]);
  });

  test("rejects insecure Jenkins job URLs", () => {
    const repoPath = "/tmp/repo";
    const configPath = makeRepoConfig("jenkins-job-insecure", repoPath, {
      providers: {
        jenkins: {
          jobs: [
            { url: "http://jenkins.example.com/job/foo" },
            { url: "https://user:token@jenkins.example.com/job/foo" },
            { url: "https://jenkins.example.com/job/ok" },
          ],
        },
      },
    });
    const { config: result, warnings } = loadConfig(repoPath, configPath, PROVIDERS);
    expect(result.providers?.jenkins?.jobs).toEqual([{ url: "https://jenkins.example.com/job/ok" }]);
    expect(warnings.filter(warning => warning.includes("providers.jenkins.jobs"))).toHaveLength(2);
  });

  test("validates OpenShift URL, namespaces, and text limits", () => {
    const repoPath = "/tmp/repo";
    const configPath = makeRepoConfig("openshift-validation", repoPath, {
      providers: {
        openshift: {
          serverUrl: " https://api.example.com:6443 ",
          consoleUrl: " https://console.example.com ",
          tokenEnvVar: "T".repeat(255),
          commitShaAnnotation: "A".repeat(255),
          namespaces: ["team-one", "Bad_Name", "x".repeat(64)],
        },
      },
    });
    const { config: result, warnings } = loadConfig(repoPath, configPath, PROVIDERS);
    expect(result.providers?.openshift).toEqual({
      serverUrl: "https://api.example.com:6443",
      consoleUrl: "https://console.example.com",
      tokenEnvVar: "T".repeat(255),
      commitShaAnnotation: "A".repeat(255),
      namespaces: ["team-one"],
    });
    expect(warnings.filter(warning => warning.includes("providers.openshift.namespaces"))).toHaveLength(2);
  });

  test("ignores an OpenShift console URL that is not HTTPS", () => {
    const repoPath = "/tmp/repo";
    const configPath = makeRepoConfig("openshift-console", repoPath, {
      providers: { openshift: { consoleUrl: "http://console.example.com" } },
    });
    const { config: result, warnings } = loadConfig(repoPath, configPath, PROVIDERS);
    expect(result.providers?.openshift?.consoleUrl).toBeUndefined();
    expect(
      warnings.some(warning => warning.includes('"providers.openshift.consoleUrl" must be a valid HTTPS URL')),
    ).toBe(true);
  });

  test("accepts OpenShift autoRefreshSeconds cycle values", () => {
    const repoPath = "/tmp/repo";
    const configPath = makeRepoConfig("openshift-refresh", repoPath, {
      providers: { openshift: { autoRefreshSeconds: 300 } },
    });
    const { config: result, warnings } = loadConfig(repoPath, configPath, PROVIDERS);
    expect(result.providers?.openshift?.autoRefreshSeconds).toBe(300);
    expect(warnings.filter(warning => warning.includes("autoRefreshSeconds"))).toHaveLength(0);
  });

  test("rejects invalid OpenShift autoRefreshSeconds", () => {
    const repoPath = "/tmp/repo";
    const configPath = makeRepoConfig("openshift-refresh-bad", repoPath, {
      providers: { openshift: { autoRefreshSeconds: 30 } },
    });
    const { config: result, warnings } = loadConfig(repoPath, configPath, PROVIDERS);
    expect(result.providers?.openshift?.autoRefreshSeconds).toBeUndefined();
    expect(warnings.some(warning => warning.includes("providers.openshift.autoRefreshSeconds"))).toBe(true);
  });

  test("maps Jenkins graphBuildLimit to fetchDepth", () => {
    const repoPath = "/tmp/repo";
    const configPath = makeRepoConfig("jenkins-graph-limit", repoPath, {
      providers: { jenkins: { graphBuildLimit: 50 } },
    });
    const { config: result } = loadConfig(repoPath, configPath, PROVIDERS);
    expect(result.providers?.jenkins?.graphBuildLimit).toBe(50);
    expect(result.providers?.jenkins?.fetchDepth).toBe(50);
  });

  test("Jenkins fetchDepth wins over graphBuildLimit", () => {
    const repoPath = "/tmp/repo";
    const configPath = makeRepoConfig("jenkins-fetch-wins", repoPath, {
      providers: { jenkins: { graphBuildLimit: 50, fetchDepth: 10 } },
    });
    const { config: result } = loadConfig(repoPath, configPath, PROVIDERS);
    expect(result.providers?.jenkins?.fetchDepth).toBe(10);
  });

  test("accepts GitHub and Jenkins cache/fetch/auto-refresh knobs", () => {
    const repoPath = "/tmp/repo";
    const configPath = makeRepoConfig("ci-knobs", repoPath, {
      providers: {
        github: { fetchDepth: 10, cacheLimit: 50, autoRefreshSeconds: 600 },
        jenkins: { fetchDepth: 10, cacheLimit: 50, autoRefreshSeconds: 0 },
      },
    });
    const { config: result, warnings } = loadConfig(repoPath, configPath, PROVIDERS);
    expect(result.providers?.github).toEqual({
      fetchDepth: 10,
      cacheLimit: 50,
      autoRefreshSeconds: 600,
    });
    expect(result.providers?.jenkins?.fetchDepth).toBe(10);
    expect(result.providers?.jenkins?.cacheLimit).toBe(50);
    expect(result.providers?.jenkins?.autoRefreshSeconds).toBe(0);
    expect(warnings).toEqual([]);
  });

  test("rejects insecure OpenShift URL and oversized text", () => {
    const repoPath = "/tmp/repo";
    const configPath = makeRepoConfig("openshift-invalid", repoPath, {
      providers: {
        openshift: {
          serverUrl: "http://api.example.com",
          tokenEnvVar: "T".repeat(256),
          commitShaAnnotation: "A".repeat(256),
        },
      },
    });
    const { config: result, warnings } = loadConfig(repoPath, configPath, PROVIDERS);
    expect(result.providers?.openshift).toEqual({});
    expect(warnings.filter(warning => warning.includes("providers.openshift"))).toHaveLength(3);
  });

  test("loads and normalizes Snyk config", () => {
    const repoPath = "/tmp/repo";
    const configPath = makeRepoConfig("snyk-config", repoPath, {
      providers: {
        snyk: {
          enabled: true,
          tokenEnvVar: " CUSTOM_SNYK_TOKEN ",
          autoScanBranches: [" main ", "release/1", "main", " ", 42, "x".repeat(256)],
          maxCachedScans: 50,
        },
      },
    });
    const { config: result, warnings } = loadConfig(repoPath, configPath, PROVIDERS);
    expect(result.providers?.snyk).toEqual({
      enabled: true,
      tokenEnvVar: "CUSTOM_SNYK_TOKEN",
      autoScanBranches: ["main", "release/1"],
      maxCachedScans: 50,
    });
    expect(warnings.filter(warning => warning.includes("providers.snyk.autoScanBranches"))).toHaveLength(2);
  });

  test("drops invalid Snyk fields", () => {
    const repoPath = "/tmp/repo";
    const configPath = makeRepoConfig("snyk-invalid", repoPath, {
      providers: {
        snyk: {
          enabled: "yes",
          tokenEnvVar: "T".repeat(256),
          autoScanBranches: "main",
          maxCachedScans: 30,
        },
      },
    });
    const { config: result, warnings } = loadConfig(repoPath, configPath, PROVIDERS);
    expect(result.providers?.snyk).toEqual({});
    expect(warnings.filter(warning => warning.includes("providers.snyk"))).toHaveLength(4);
  });

  test("drops invalid trusted enterprise host from repo config", () => {
    const repoPath = "/tmp/repo";
    const configPath = makeRepoConfig("github-enterprise-host-invalid", repoPath, {
      providers: { github: { trustedEnterpriseHost: "https://bad.example.com" } },
    });
    const { config: result, warnings } = loadConfig(repoPath, configPath, PROVIDERS);
    expect(result.providers?.github?.trustedEnterpriseHost).toBeUndefined();
    expect(warnings.some(w => w.includes("providers.github.trustedEnterpriseHost"))).toBe(true);
  });

  test("drops oversized general text and provider config fields with warnings", () => {
    const repoPath = "/tmp/repo";
    const configPath = makeRepoConfig("oversized-config-fields", repoPath, {
      theme: "t".repeat(256),
      branch: "b".repeat(256),
      providers: {
        github: { tokenEnvVar: "g".repeat(256) },
        jenkins: {
          username: "u".repeat(256),
          tokenEnvVar: "j".repeat(256),
          jobs: [{ url: "h".repeat(2049), label: "l".repeat(256) }],
        },
      },
    });
    const { config: result, warnings } = loadConfig(repoPath, configPath, PROVIDERS);
    expect(result.theme).toBeUndefined();
    expect(result.branch).toBeUndefined();
    expect(result.providers?.github?.tokenEnvVar).toBeUndefined();
    expect(result.providers?.jenkins?.username).toBeUndefined();
    expect(result.providers?.jenkins?.tokenEnvVar).toBeUndefined();
    expect(result.providers?.jenkins?.jobs).toEqual([]);
    expect(warnings.length).toBeGreaterThanOrEqual(5);
  });

  test("returns empty object for invalid JSON", () => {
    const configPath = makeTempConfig("bad-json", "not json!!!");
    const { config: result, warnings } = loadConfig("/tmp/repo", configPath, PROVIDERS);
    expect(result).toEqual({});
    expect(warnings.length).toBeGreaterThan(0);
  });

  test("returns empty object when config is an array", () => {
    const configPath = makeTempConfig("array-config", "[1, 2, 3]");
    const { config: result, warnings } = loadConfig("/tmp/repo", configPath, PROVIDERS);
    expect(result).toEqual({});
    expect(warnings.length).toBeGreaterThan(0);
  });

  test("returns empty object when config is null", () => {
    const configPath = makeTempConfig("null-config", "null");
    const { config: result, warnings } = loadConfig("/tmp/repo", configPath, PROVIDERS);
    expect(result).toEqual({});
    expect(warnings.length).toBeGreaterThan(0);
  });

  test("validates all config fields", () => {
    const repoPath = "/tmp/repo";
    const configPath = makeRepoConfig("full-config", repoPath, {
      theme: "catppuccin-latte",
      pageSize: 500,
      branch: "develop",
      showAllBranches: false,
      autoRefreshSeconds: 10,
      autoFetchSeconds: 60,
    });
    const { config: result } = loadConfig(repoPath, configPath, PROVIDERS);
    expect(result).toEqual({
      theme: "catppuccin-latte",
      pageSize: 500,
      branch: "develop",
      showAllBranches: false,
      autoRefreshSeconds: 10,
      autoFetchSeconds: 60,
    });
  });

  test.each([
    { label: "theme (not a string)", config: { theme: 42 }, field: "theme" as const, hasWarning: true },
    { label: "empty theme string", config: { theme: "" }, field: "theme" as const, hasWarning: false },
    { label: "pageSize (non-integer)", config: { pageSize: 1.5 }, field: "pageSize" as const, hasWarning: false },
    { label: "pageSize (zero)", config: { pageSize: 0 }, field: "pageSize" as const, hasWarning: false },
    { label: "pageSize (negative)", config: { pageSize: -10 }, field: "pageSize" as const, hasWarning: false },
    { label: "branch (empty string)", config: { branch: "" }, field: "branch" as const, hasWarning: false },
    {
      label: "showAllBranches (not boolean)",
      config: { showAllBranches: "yes" },
      field: "showAllBranches" as const,
      hasWarning: false,
    },
    {
      label: "autoRefreshSeconds (negative)",
      config: { autoRefreshSeconds: -5 },
      field: "autoRefreshSeconds" as const,
      hasWarning: false,
    },
    {
      label: "autoFetchSeconds (negative)",
      config: { autoFetchSeconds: -5 },
      field: "autoFetchSeconds" as const,
      hasWarning: false,
    },
  ])("drops invalid $label", ({ config, field, hasWarning }) => {
    const repoPath = "/tmp/repo";
    const configPath = makeRepoConfig(`bad-${field}`, repoPath, config);
    const { config: result, warnings } = loadConfig(repoPath, configPath, PROVIDERS);
    expect(result[field]).toBeUndefined();
    if (hasWarning) expect(warnings.length).toBeGreaterThan(0);
  });

  test("allows autoRefreshSeconds of 0 (off)", () => {
    const repoPath = "/tmp/repo";
    const configPath = makeRepoConfig("refresh-zero", repoPath, { autoRefreshSeconds: 0 });
    const { config: result } = loadConfig(repoPath, configPath, PROVIDERS);
    expect(result.autoRefreshSeconds).toBe(0);
  });

  test("allows autoFetchSeconds of 0 (off)", () => {
    const repoPath = "/tmp/repo";
    const configPath = makeRepoConfig("fetch-zero", repoPath, { autoFetchSeconds: 0 });
    const { config: result } = loadConfig(repoPath, configPath, PROVIDERS);
    expect(result.autoFetchSeconds).toBe(0);
  });

  test("ignores unknown keys silently", () => {
    const repoPath = "/tmp/repo";
    const configPath = makeRepoConfig("unknown-keys", repoPath, { theme: "nord", unknownKey: true, foo: "bar" });
    const { config: result } = loadConfig(repoPath, configPath, PROVIDERS);
    expect(result).toEqual({ theme: "nord" });
    expect((result as Record<string, unknown>).unknownKey).toBeUndefined();
  });

  test("keeps valid fields and drops invalid ones in same config", () => {
    const repoPath = "/tmp/repo";
    const configPath = makeRepoConfig("mixed-validity", repoPath, {
      theme: "dracula",
      pageSize: -1,
      branch: "main",
      showAllBranches: 42,
    });
    const { config: result } = loadConfig(repoPath, configPath, PROVIDERS);
    expect(result.theme).toBe("dracula");
    expect(result.pageSize).toBeUndefined();
    expect(result.branch).toBe("main");
    expect(result.showAllBranches).toBeUndefined();
  });

  test("reads only from repos[path], ignoring global top-level", () => {
    const repoPath = "/tmp/my-repo";
    const configPath = makeTempConfig("repo-overrides", {
      theme: "catppuccin-mocha",
      pageSize: 200,
      repos: {
        [resolve(repoPath)]: {
          pageSize: 500,
          branch: "develop",
        },
      },
    });
    const { config: result } = loadConfig(repoPath, configPath, PROVIDERS);
    // Global top-level theme is NOT inherited — only repo entry fields
    expect(result.theme).toBeUndefined();
    expect(result.pageSize).toBe(500);
    expect(result.branch).toBe("develop");
  });

  test("returns empty config when repos map has no entry for this repo", () => {
    const configPath = makeTempConfig("repo-miss", {
      theme: "gruvbox",
      repos: {
        "/some/other/repo": { pageSize: 999 },
      },
    });
    const { config: result } = loadConfig("/tmp/my-repo", configPath, PROVIDERS);
    // No entry for this repo — returns empty (global top-level ignored)
    expect(result).toEqual({});
  });

  test("validates repo-specific config fields", () => {
    const repoPath = "/tmp/my-repo";
    const configPath = makeRepoConfig("repo-invalid", repoPath, {
      pageSize: -1,
      branch: "main",
    });
    const { config: result } = loadConfig(repoPath, configPath, PROVIDERS);
    expect(result.pageSize).toBeUndefined();
    expect(result.branch).toBe("main");
  });

  test("ignores repos key that is not an object", () => {
    const configPath = makeTempConfig("repos-not-obj", {
      theme: "nord",
      repos: "invalid",
    });
    const { config: result } = loadConfig("/tmp/repo", configPath, PROVIDERS);
    expect(result).toEqual({});
  });

  test("ignores repo entry that is not an object", () => {
    const repoPath = "/tmp/my-repo";
    const configPath = makeTempConfig("repo-entry-invalid", {
      theme: "nord",
      repos: {
        [resolve(repoPath)]: "not an object",
      },
    });
    const { config: result } = loadConfig(repoPath, configPath, PROVIDERS);
    expect(result).toEqual({});
  });
});

describe("loadConfigs", () => {
  test("gives each repository's settings from one read, as loadConfig gives them", () => {
    const path = makeTempConfig("many", {
      repos: {
        [resolve("/code/a")]: { group: "shop", providers: { jenkins: { enabled: true, username: "ci-bot" } } },
        [resolve("/code/b")]: { group: "other" },
      },
    });
    const many = loadConfigs(["/code/a", "/code/b", "/code/none"], path, PROVIDERS);
    expect(many.get("/code/a")).toEqual(loadConfig("/code/a", path, PROVIDERS).config);
    expect(many.get("/code/b")).toEqual(loadConfig("/code/b", path, PROVIDERS).config);
    expect(many.get("/code/none")).toEqual(loadConfig("/code/none", path, PROVIDERS).config);
  });
});

describe("mergeOptions", () => {
  const emptyConfig: CodepulseConfig = {};

  test("all defaults when no CLI and no config", () => {
    const result = mergeOptions({ repoPath: "/tmp/repo" }, emptyConfig);
    expect(result).toEqual({
      repoPath: "/tmp/repo",
      branch: undefined,
      all: true,
      maxCount: DEFAULT_MAX_COUNT,
      themeName: "codepulse-original",
      autoRefreshInterval: DEFAULT_AUTO_REFRESH_INTERVAL,
      autoFetchInterval: 0,
    });
  });

  test("config values used when present", () => {
    const result = mergeOptions(
      { repoPath: "/repo" },
      {
        theme: "gruvbox",
        pageSize: 300,
        branch: "develop",
        showAllBranches: false,
        autoRefreshSeconds: 10,
        autoFetchSeconds: 60,
      },
    );
    expect(result.branch).toBe("develop");
    expect(result.all).toBe(false);
    expect(result.maxCount).toBe(300);
    expect(result.themeName).toBe("gruvbox");
    expect(result.autoRefreshInterval).toBe(10000);
    expect(result.autoFetchInterval).toBe(60000);
  });

  test("config showAllBranches respected when no CLI branch and no CLI all", () => {
    const result = mergeOptions({ repoPath: "/repo" }, { showAllBranches: true });
    expect(result.all).toBe(true);
    expect(result.branch).toBeUndefined();
  });

  test("config showAllBranches=false without branch", () => {
    const result = mergeOptions({ repoPath: "/repo" }, { showAllBranches: false });
    expect(result.all).toBe(false);
    expect(result.branch).toBeUndefined();
  });

  test("config branch implies all=false even with config showAllBranches=true", () => {
    const result = mergeOptions({ repoPath: "/repo" }, { branch: "main", showAllBranches: true });
    expect(result.branch).toBe("main");
    expect(result.all).toBe(false);
  });

  test("config branch used when CLI branch is undefined", () => {
    const result = mergeOptions({ repoPath: "/repo" }, { branch: "release" });
    expect(result.branch).toBe("release");
    expect(result.all).toBe(false);
  });

  test("autoRefreshSeconds=0 in config produces 0ms interval", () => {
    const result = mergeOptions({ repoPath: "/repo" }, { autoRefreshSeconds: 0 });
    expect(result.autoRefreshInterval).toBe(0);
  });

  test("autoFetchSeconds=0 in config produces 0ms interval", () => {
    const result = mergeOptions({ repoPath: "/repo" }, { autoFetchSeconds: 0 });
    expect(result.autoFetchInterval).toBe(0);
  });

  test("default autoRefreshInterval used when config has no autoRefreshSeconds", () => {
    const result = mergeOptions({ repoPath: "/repo" }, {});
    expect(result.autoRefreshInterval).toBe(DEFAULT_AUTO_REFRESH_INTERVAL);
  });

  test("default autoFetchInterval is off", () => {
    const result = mergeOptions({ repoPath: "/repo" }, {});
    expect(result.autoFetchInterval).toBe(0);
  });

  test("default theme is codepulse-original", () => {
    const result = mergeOptions({ repoPath: "/repo" }, {});
    expect(result.themeName).toBe("codepulse-original");
  });

  test("default maxCount is DEFAULT_MAX_COUNT", () => {
    const result = mergeOptions({ repoPath: "/repo" }, {});
    expect(result.maxCount).toBe(DEFAULT_MAX_COUNT);
  });
});

describe("getKnownRepoInfos", () => {
  test("returns repo paths with grouping metadata", () => {
    const repoPath = "/tmp/repo-a";
    const configPath = makeRepoConfig("known-repo-infos", repoPath, {
      group: " platform ",
      appName: " API Gateway ",
    });
    expect(getKnownRepoInfos(configPath)).toEqual([
      { path: resolve(repoPath), group: "platform", appName: "API Gateway" },
    ]);
  });

  test("drops invalid grouping metadata from known repo infos", () => {
    const repoPath = "/tmp/repo-a";
    const configPath = makeRepoConfig("known-repo-infos-invalid", repoPath, {
      group: "g".repeat(65),
      appName: "",
    });
    expect(getKnownRepoInfos(configPath)).toEqual([{ path: resolve(repoPath) }]);
  });
});

describe("resolveConfigInfo", () => {
  test("returns globalPath matching the provided configPath", () => {
    const dir = makeTempDir("resolve-info");
    const configPath = join(dir, "config.json");
    const result = resolveConfigInfo("/tmp/repo", configPath);
    expect(result.globalPath).toBe(configPath);
  });

  test("reports globalExists=false when config does not exist", () => {
    const configPath = join(makeTempDir("resolve-missing"), "config.json");
    const result = resolveConfigInfo("/tmp/repo", configPath);
    expect(result.globalExists).toBe(false);
    expect(result.hasRepoOverrides).toBe(false);
  });

  test("reports globalExists=true when config exists", () => {
    const configPath = makeTempConfig("resolve-exists", { theme: "nord" });
    const result = resolveConfigInfo("/tmp/repo", configPath);
    expect(result.globalExists).toBe(true);
  });

  test("detects repo overrides when present in config", () => {
    const repoPath = "/tmp/my-repo";
    const configPath = makeTempConfig("resolve-repo", {
      repos: {
        [resolve(repoPath)]: { pageSize: 500 },
      },
    });
    const result = resolveConfigInfo(repoPath, configPath);
    expect(result.hasRepoOverrides).toBe(true);
  });

  test("hasRepoOverrides=false when repos map has no entry for this repo", () => {
    const configPath = makeTempConfig("resolve-no-repo", {
      repos: {
        "/some/other/repo": { pageSize: 100 },
      },
    });
    const result = resolveConfigInfo("/tmp/my-repo", configPath);
    expect(result.hasRepoOverrides).toBe(false);
  });

  test("hasRepoOverrides=false when repos key is not an object", () => {
    const configPath = makeTempConfig("resolve-repos-bad", {
      repos: "invalid",
    });
    const result = resolveConfigInfo("/tmp/my-repo", configPath);
    expect(result.hasRepoOverrides).toBe(false);
  });

  test("handles corrupt config file gracefully", () => {
    const configPath = makeTempConfig("resolve-corrupt", "not json!!!");
    const result = resolveConfigInfo("/tmp/repo", configPath);
    expect(result.globalExists).toBe(true);
    expect(result.hasRepoOverrides).toBe(false);
  });
});

describe("dashboard settings", () => {
  test("the time window and mode round-trip, and writing one keeps the other and the providers", () => {
    const repoPath = "/tmp/repo";
    const configPath = makeRepoConfig("dashboard-roundtrip", repoPath, { providers: { github: { enabled: true } } });
    expect(writeConfig({ dashboard: { windowDays: 10, mode: "problems first" } }, repoPath, configPath)).toBe(true);
    expect(writeConfig({ dashboard: { mode: "problems only" } }, repoPath, configPath)).toBe(true);
    const { config, warnings } = loadConfig(repoPath, configPath, PROVIDERS);
    expect(config.dashboard).toEqual({ windowDays: 10, mode: "problems only" });
    expect(config.providers?.github?.enabled).toBe(true);
    expect(writeConfig({ dashboard: { enabled: false } }, repoPath, configPath)).toBe(true);
    expect(loadConfig(repoPath, configPath, PROVIDERS).config.dashboard).toEqual({
      enabled: false,
      windowDays: 10,
      mode: "problems only",
    });
    expect(warnings).toEqual([]);
  });

  test("values the Dashboard does not offer are ignored with a warning", () => {
    const repoPath = "/tmp/repo";
    const configPath = makeRepoConfig("dashboard-invalid", repoPath, {
      dashboard: { enabled: "yes", windowDays: 14, mode: "loudest first" },
    });
    const { config, warnings } = loadConfig(repoPath, configPath, PROVIDERS);
    expect(config.dashboard).toEqual({});
    expect(warnings).toHaveLength(3);
    expect(warnings[0]).toContain('"dashboard.enabled" must be a boolean');
    expect(warnings[2]).toContain('"dashboard.mode" must be one of most recent, problems first, problems only');
  });

  test("an older version's knot size is left alone, without a warning: the Dashboard has no knots any more", () => {
    const repoPath = "/tmp/repo";
    const configPath = makeRepoConfig("dashboard-knots", repoPath, { dashboard: { windowDays: 3, knotMinutes: 60 } });
    expect(loadConfig(repoPath, configPath, PROVIDERS)).toEqual({
      config: { dashboard: { windowDays: 3 } },
      warnings: [],
    });
    // The next write of the Dashboard's settings takes it out of the file.
    expect(writeConfig({ dashboard: { mode: "problems first" } }, repoPath, configPath)).toBe(true);
    expect(readFileSync(configPath, "utf-8")).not.toContain("knotMinutes");
  });
});

describe("start view", () => {
  test("the view codepulse starts in round-trips, and one it does not have is ignored with a warning", () => {
    const repoPath = "/tmp/repo";
    const configPath = makeRepoConfig("start-view", repoPath, {});
    expect(writeConfig({ startView: "dashboard" }, repoPath, configPath)).toBe(true);
    expect(loadConfig(repoPath, configPath, PROVIDERS)).toEqual({ config: { startView: "dashboard" }, warnings: [] });
    const invalid = makeRepoConfig("start-view-invalid", repoPath, { startView: "graph" });
    const { config, warnings } = loadConfig(repoPath, invalid, PROVIDERS);
    expect(config.startView).toBeUndefined();
    expect(warnings).toHaveLength(1);
  });

  test("it starts in the chosen view while that provider is turned on, else in Git", () => {
    expect(startViewFor({}, PROVIDERS)).toBe("git");
    expect(startViewFor({ startView: "dashboard" }, PROVIDERS)).toBe("dashboard");
    expect(startViewFor({ startView: "dashboard", dashboard: { enabled: false } }, PROVIDERS)).toBe("git");
    expect(startViewFor({ startView: "jenkins", providers: { jenkins: { enabled: true } } }, PROVIDERS)).toBe(
      "jenkins",
    );
    expect(startViewFor({ startView: "jenkins", providers: { jenkins: { enabled: false } } }, PROVIDERS)).toBe("git");
    expect(startViewFor({ startView: "github-actions" }, PROVIDERS)).toBe("git");
    expect(startViewFor({ startView: "snyk", providers: { snyk: { enabled: true } } }, PROVIDERS)).toBe("snyk");
    expect(startViewFor({ startView: "openshift", providers: { openshift: { enabled: true } } }, PROVIDERS)).toBe(
      "openshift",
    );
  });
});

describe("writeConfig", () => {
  test("a provider setting cleared is gone from the file: a host no longer trusted stays untrusted after a reload", () => {
    const dir = makeTempDir("write-clear");
    const configPath = join(dir, "config.json");
    const repoPath = "/tmp/my-repo";
    const github = { enabled: true, tokenEnvVar: "GITHUB_TOKEN", trustedEnterpriseHost: "ghe.example.com" };
    expect(writeConfig({ providers: { github } }, repoPath, configPath)).toBe(true);
    expect(loadConfig(repoPath, configPath, PROVIDERS).config.providers?.github?.trustedEnterpriseHost).toBe(
      "ghe.example.com",
    );
    // Allow host turned off: the Menu saves the host as cleared.
    expect(writeConfig({ providers: { github: { trustedEnterpriseHost: null } } }, repoPath, configPath)).toBe(true);
    const reloaded = loadConfig(repoPath, configPath, PROVIDERS).config.providers?.github;
    expect(reloaded?.trustedEnterpriseHost).toBeUndefined();
    expect(reloaded?.enabled).toBe(true);
    // A field not given, or given as undefined, is kept: only one given as cleared (null) goes.
    expect(
      writeConfig({ providers: { github: { enabled: false, tokenEnvVar: undefined } } }, repoPath, configPath),
    ).toBe(true);
    expect(loadConfig(repoPath, configPath, PROVIDERS).config.providers?.github?.tokenEnvVar).toBe("GITHUB_TOKEN");
  });

  test("a setting the app ignores as invalid stays in the file: backfill and saves never remove what they didn't set", () => {
    const dir = makeTempDir("write-keep-invalid");
    const configPath = join(dir, "config.json");
    const repoPath = "/tmp/my-repo";
    const username = "u".repeat(256);
    const raw = { trustedEnterpriseHost: "https://ghe.example.com" };
    expect(writeConfig({ providers: { github: raw, jenkins: { username } } } as never, repoPath, configPath)).toBe(
      true,
    );
    // Read: both refused with a warning, so the app resolves them to nothing.
    const { config, warnings } = loadConfig(repoPath, configPath, PROVIDERS);
    expect(config.providers?.github?.trustedEnterpriseHost).toBeUndefined();
    expect(warnings.length).toBeGreaterThan(0);
    backfillRepoConfig(repoPath, configPath, PROVIDERS);
    const file = JSON.parse(readFileSync(configPath, "utf-8")).repos[resolve(repoPath)].providers;
    expect(file.github.trustedEnterpriseHost).toBe("https://ghe.example.com");
    expect(file.jenkins.username).toBe(username);
    // Backfill writes no default that has no value: OpenShift's console address stays absent.
    expect(Object.hasOwn(file.openshift, "consoleUrl")).toBe(false);
  });

  test("creates new config file with repo entry", () => {
    const dir = makeTempDir("write-new");
    const configPath = join(dir, "config.json");
    const repoPath = "/tmp/my-repo";
    const result = writeConfig(
      { group: "platform", appName: "API Gateway", theme: "nord", pageSize: 100, branch: "develop" },
      repoPath,
      configPath,
    );
    expect(result).toBe(true);
    expect(existsSync(configPath)).toBe(true);
    const content = JSON.parse(readFileSync(configPath, "utf-8"));
    expect(content.repos[resolve(repoPath)].group).toBe("platform");
    expect(content.repos[resolve(repoPath)].appName).toBe("API Gateway");
    expect(content.repos[resolve(repoPath)].theme).toBe("nord");
    expect(content.repos[resolve(repoPath)].pageSize).toBe(100);
    expect(content.repos[resolve(repoPath)].branch).toBe("develop");
  });

  test("creates parent directories when they do not exist", () => {
    const dir = makeTempDir("write-nested");
    const configPath = join(dir, "deep", "nested", "config.json");
    const repoPath = "/tmp/my-repo";
    const result = writeConfig({ theme: "gruvbox" }, repoPath, configPath);
    expect(result).toBe(true);
    expect(existsSync(configPath)).toBe(true);
    const content = JSON.parse(readFileSync(configPath, "utf-8"));
    expect(content.repos[resolve(repoPath)].theme).toBe("gruvbox");
  });

  test("merges with existing file preserving unknown top-level keys", () => {
    const dir = makeTempDir("write-merge");
    const configPath = join(dir, "config.json");
    writeFileSync(configPath, JSON.stringify({ customKey: "preserve-me" }, null, 2));
    const repoPath = "/tmp/my-repo";
    const result = writeConfig({ theme: "catppuccin-mocha", pageSize: 200 }, repoPath, configPath);
    expect(result).toBe(true);
    const content = JSON.parse(readFileSync(configPath, "utf-8"));
    expect(content.customKey).toBe("preserve-me");
    expect(content.repos[resolve(repoPath)].theme).toBe("catppuccin-mocha");
    expect(content.repos[resolve(repoPath)].pageSize).toBe(200);
  });

  test("refuses to overwrite corrupt existing file", () => {
    const dir = makeTempDir("write-corrupt");
    const configPath = join(dir, "config.json");
    writeFileSync(configPath, "not valid json!!!");
    const repoPath = "/tmp/my-repo";
    clearDebugEvents();
    expect(writeConfig({ theme: "dracula" }, repoPath, configPath)).toBe(false);
    // Said in Debug, not over the screen.
    expect(getDebugEvents()).toMatchObject([{ source: "Settings", status: "error" }]);
    expect(readFileSync(configPath, "utf-8")).toBe("not valid json!!!");
  });

  test("refuses to overwrite existing file that is an array", () => {
    const dir = makeTempDir("write-array");
    const configPath = join(dir, "config.json");
    writeFileSync(configPath, JSON.stringify([1, 2, 3]));
    const repoPath = "/tmp/my-repo";
    const errorSpy = spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(writeConfig({ pageSize: 500 }, repoPath, configPath)).toBe(false);
    } finally {
      errorSpy.mockRestore();
    }
    expect(readFileSync(configPath, "utf-8")).toBe("[1,2,3]");
  });

  test("replaces the file atomically without leaving temp files", () => {
    const dir = makeTempDir("write-atomic");
    const configPath = join(dir, "config.json");
    writeConfig({ theme: "nord" }, "/tmp/my-repo", configPath);
    writeConfig({ theme: "dracula" }, "/tmp/other-repo", configPath);
    expect(readdirSync(dir)).toEqual(["config.json"]);
    const content = JSON.parse(readFileSync(configPath, "utf-8"));
    expect(Object.keys(content.repos)).toHaveLength(2);
  });

  test("writes JSON with 2-space indent and trailing newline", () => {
    const dir = makeTempDir("write-format");
    const configPath = join(dir, "config.json");
    const repoPath = "/tmp/my-repo";
    writeConfig({ theme: "nord" }, repoPath, configPath);
    const raw = readFileSync(configPath, "utf-8");
    expect(raw).toContain('"theme": "nord"');
    expect(raw.endsWith("\n")).toBe(true);
  });

  test("only writes config fields that are defined", () => {
    const dir = makeTempDir("write-partial");
    const configPath = join(dir, "config.json");
    const repoPath = "/tmp/my-repo";
    writeConfig({ theme: "nord" }, repoPath, configPath);
    const content = JSON.parse(readFileSync(configPath, "utf-8"));
    const entry = content.repos[resolve(repoPath)];
    expect(entry.theme).toBe("nord");
    expect(entry.pageSize).toBeUndefined();
    expect(entry.branch).toBeUndefined();
    expect(entry.showAllBranches).toBeUndefined();
    expect(entry.autoRefreshSeconds).toBeUndefined();
    expect(entry.autoFetchSeconds).toBeUndefined();
  });

  test("preserves other repo entries", () => {
    const dir = makeTempDir("write-repo-others");
    const configPath = join(dir, "config.json");
    const otherRepo = "/tmp/other-repo";
    writeFileSync(
      configPath,
      JSON.stringify(
        {
          repos: {
            [resolve(otherRepo)]: { pageSize: 100 },
          },
        },
        null,
        2,
      ),
    );
    const myRepo = "/tmp/my-repo";
    writeConfig({ pageSize: 500 }, myRepo, configPath);
    const content = JSON.parse(readFileSync(configPath, "utf-8"));
    expect(content.repos[resolve(otherRepo)].pageSize).toBe(100);
    expect(content.repos[resolve(myRepo)].pageSize).toBe(500);
  });

  test("merges with existing repo entry", () => {
    const dir = makeTempDir("write-repo-merge");
    const configPath = join(dir, "config.json");
    const repoPath = "/tmp/my-repo";
    writeFileSync(
      configPath,
      JSON.stringify(
        {
          repos: {
            [resolve(repoPath)]: { branch: "main", pageSize: 200 },
          },
        },
        null,
        2,
      ),
    );
    writeConfig({ pageSize: 500 }, repoPath, configPath);
    const content = JSON.parse(readFileSync(configPath, "utf-8"));
    expect(content.repos[resolve(repoPath)].branch).toBe("main");
    expect(content.repos[resolve(repoPath)].pageSize).toBe(500);
  });

  test("round-trip: writeConfig then loadConfig reads back same values", () => {
    const dir = makeTempDir("write-roundtrip");
    const configPath = join(dir, "config.json");
    const repoPath = "/tmp/repo";
    const original: CodepulseConfig = {
      theme: "catppuccin-latte",
      pageSize: 300,
      branch: "develop",
      showAllBranches: false,
      autoRefreshSeconds: 60,
      autoFetchSeconds: 120,
    };
    writeConfig(original, repoPath, configPath);
    const { config: loaded } = loadConfig(repoPath, configPath, PROVIDERS);
    expect(loaded).toEqual(original);
  });

  test("round-trip: Jenkins job", () => {
    const dir = makeTempDir("write-jenkins-multibranch");
    const configPath = join(dir, "config.json");
    const repoPath = "/tmp/repo";
    const original: CodepulseConfig = {
      providers: {
        jenkins: {
          jobs: [{ url: "https://jenkins.example.com/job/service", label: "Service" }],
        },
      },
    };
    writeConfig(original, repoPath, configPath);
    expect(loadConfig(repoPath, configPath, PROVIDERS).config).toEqual(original);
  });

  test("round-trip: Snyk config preserves unknown provider keys", () => {
    const configPath = makeRepoConfig("write-snyk", "/tmp/repo", {
      providers: { snyk: { customKey: "preserve-me" } },
    });
    const repoPath = "/tmp/repo";
    const original: CodepulseConfig = {
      providers: {
        snyk: {
          enabled: true,
          tokenEnvVar: "SNYK_API_TOKEN",
          autoScanBranches: ["main", "develop"],
          maxCachedScans: 50,
        },
      },
    };
    writeConfig(original, repoPath, configPath);
    expect(loadConfig(repoPath, configPath, PROVIDERS).config).toEqual(original);
    const content = JSON.parse(readFileSync(configPath, "utf-8"));
    expect(content.repos[resolve(repoPath)].providers.snyk.customKey).toBe("preserve-me");
  });

  test("round-trip: multiple repos with independent settings", () => {
    const dir = makeTempDir("write-roundtrip-multi");
    const configPath = join(dir, "config.json");
    const repo1 = "/tmp/repo-a";
    const repo2 = "/tmp/repo-b";
    writeConfig({ theme: "nord", pageSize: 200 }, repo1, configPath);
    writeConfig({ pageSize: 500, branch: "develop" }, repo2, configPath);
    const { config: loaded1 } = loadConfig(repo1, configPath, PROVIDERS);
    const { config: loaded2 } = loadConfig(repo2, configPath, PROVIDERS);
    expect(loaded1.theme).toBe("nord");
    expect(loaded1.pageSize).toBe(200);
    expect(loaded1.branch).toBeUndefined();
    expect(loaded2.theme).toBeUndefined();
    expect(loaded2.pageSize).toBe(500);
    expect(loaded2.branch).toBe("develop");
  });
});

describe("copy prompts", () => {
  test("are kept at the top of the file for every repository, and in a repository's settings for its own", () => {
    const repo = makeTempDir("prompts-repo");
    const path = makeRepoConfig("prompts", repo, { theme: "dracula" });
    expect(loadCopyPrompts(repo, path)).toEqual({ scope: "global", global: {}, repository: null });
    expect(writeCopyPrompts(repo, { kind: "enabled", enabled: false }, path)).toBe(true);
    expect(writeCopyPrompts(repo, { kind: "scope", scope: "repository" }, path)).toBe(true);
    expect(writeCopyPrompts(repo, { kind: "text", copy: GITHUB_RUN_COPY, text: "Own." }, path)).toBe(true);
    // A repository's change keeps them, and they keep its settings.
    expect(writeConfig({ pageSize: 300 }, repo, path)).toBe(true);
    expect(loadCopyPrompts(repo, path)).toEqual({
      scope: "repository",
      global: { enabled: false },
      repository: { enabled: false, prompts: { "github.run": "Own." } },
    });
    expect(loadConfig(repo, path).config).toMatchObject({ theme: "dracula", pageSize: 300 });
    // Back to global, prompts on: nothing global is changed, so the file holds none at its top.
    expect(writeCopyPrompts(repo, { kind: "scope", scope: "global" }, path)).toBe(true);
    expect(writeCopyPrompts(repo, { kind: "enabled", enabled: true }, path)).toBe(true);
    expect(JSON.parse(readFileSync(path, "utf-8"))).not.toHaveProperty("copyPrompts");
  });

  test("a change applies to the file as it is, keeping what another window wrote since", () => {
    const repo = makeTempDir("prompts-two-windows");
    const path = makeRepoConfig("prompts-two", repo, {});
    // Two windows read the same file: each writes only its own change.
    expect(writeCopyPrompts(repo, { kind: "text", copy: GITHUB_RUN_COPY, text: "From A." }, path)).toBe(true);
    expect(writeCopyPrompts(repo, { kind: "text", copy: JENKINS_BUILD_COPY, text: "From B." }, path)).toBe(true);
    expect(loadCopyPrompts(repo, path).global).toEqual({
      prompts: { "github.run": "From A.", "jenkins.build": "From B." },
    });
  });

  test("a repository whose settings hold only its prompts is still new: the setup opens, the list leaves it out", () => {
    const repo = makeTempDir("prompts-only");
    const path = makeTempConfig("prompts-only-config", {});
    expect(writeCopyPrompts(repo, { kind: "scope", scope: "repository" }, path)).toBe(true);
    expect(resolveConfigInfo(repo, path).hasRepoOverrides).toBe(false);
    expect(getKnownRepoInfos(path)).toEqual([]);
  });

  test("never replace a file that can't be read", () => {
    const repo = makeTempDir("prompts-broken-repo");
    const path = makeTempConfig("prompts-broken", "{ not json");
    const error = spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(writeCopyPrompts(repo, { kind: "enabled", enabled: false }, path)).toBe(false);
    } finally {
      error.mockRestore();
    }
    expect(readFileSync(path, "utf-8")).toBe("{ not json");
  });
});

describe("auto fast-forward", () => {
  test("is off by default, round-trips per repository, and a value that is not a boolean is ignored with a warning", () => {
    expect(defaultConfig(PROVIDERS).autoFastForward).toBe(false);
    const repoPath = "/tmp/repo";
    const configPath = makeRepoConfig("auto-fast-forward", repoPath, {});
    expect(writeConfig({ autoFastForward: true }, repoPath, configPath)).toBe(true);
    expect(loadConfig(repoPath, configPath, PROVIDERS)).toEqual({ config: { autoFastForward: true }, warnings: [] });
    const invalid = makeRepoConfig("auto-fast-forward-invalid", repoPath, { autoFastForward: "yes" });
    const { config, warnings } = loadConfig(repoPath, invalid, PROVIDERS);
    expect(config.autoFastForward).toBeUndefined();
    expect(warnings).toEqual([expect.stringContaining('"autoFastForward" must be a boolean')]);
  });
});

describe("tooltips", () => {
  test("are on with a 500 ms delay by default, round-trip per repository, and a wrong value is ignored with a warning", () => {
    expect(defaultConfig(PROVIDERS).tooltips).toBe(true);
    expect(defaultConfig(PROVIDERS).tooltipDelayMs).toBe(500);
    const repoPath = "/tmp/repo";
    const configPath = makeRepoConfig("tooltips", repoPath, {});
    expect(writeConfig({ tooltips: false, tooltipDelayMs: 0 }, repoPath, configPath)).toBe(true);
    expect(loadConfig(repoPath, configPath, PROVIDERS)).toEqual({
      config: { tooltips: false, tooltipDelayMs: 0 },
      warnings: [],
    });
    const invalid = makeRepoConfig("tooltips-invalid", repoPath, { tooltips: "no", tooltipDelayMs: -5 });
    const { config, warnings } = loadConfig(repoPath, invalid, PROVIDERS);
    expect(config.tooltips).toBeUndefined();
    expect(config.tooltipDelayMs).toBeUndefined();
    expect(warnings).toEqual([
      expect.stringContaining('"tooltips" must be a boolean'),
      expect.stringContaining('"tooltipDelayMs" must be a non-negative number'),
    ]);
  });
});

describe("tall commit blocks", () => {
  test("are off by default, round-trip per repository, and a wrong value is ignored with a warning", () => {
    expect(defaultConfig(PROVIDERS).tallCommitBlocks).toBe(false);
    const repoPath = "/tmp/repo";
    const configPath = makeRepoConfig("tall-commit-blocks", repoPath, {});
    expect(writeConfig({ tallCommitBlocks: true }, repoPath, configPath)).toBe(true);
    expect(loadConfig(repoPath, configPath, PROVIDERS)).toEqual({ config: { tallCommitBlocks: true }, warnings: [] });
    const invalid = makeRepoConfig("tall-commit-blocks-invalid", repoPath, { tallCommitBlocks: "yes" });
    const { config, warnings } = loadConfig(repoPath, invalid, PROVIDERS);
    expect(config.tallCommitBlocks).toBeUndefined();
    expect(warnings).toEqual([expect.stringContaining('"tallCommitBlocks" must be a boolean')]);
  });
});

describe("config warnings", () => {
  test("go to Debug, each once: the config is read again on every reload and repository switch", () => {
    clearDebugEvents();
    const repoPath = "/tmp/repo";
    const configPath = makeRepoConfig("warnings-to-debug", repoPath, { dashboard: { enabled: "yes" } });
    const { warnings } = loadConfig(repoPath, configPath, PROVIDERS);
    expect(warnings).toHaveLength(1);
    reportConfigWarnings(warnings);
    reportConfigWarnings(loadConfig(repoPath, configPath, PROVIDERS).warnings);
    expect(getDebugEvents().map(event => event.message)).toEqual(warnings);
    expect(getDebugEvents()[0]?.source).toBe("error");
    clearDebugEvents();
  });
});

describe("the settings file's permissions", () => {
  test.skipIf(process.platform === "win32")(
    "a written settings file and a folder made for it are the user's only, as the cache is",
    () => {
      const repoPath = "/tmp/repo";
      const configPath = makeTempConfig("permissions", {});
      expect(writeConfig({ dashboard: { mode: "problems only" } }, repoPath, configPath)).toBe(true);
      expect(statSync(configPath).mode & 0o777).toBe(0o600);
      const fresh = join(makeTempDir("permissions-new"), "codepulse", "config.json");
      expect(writeConfig({ dashboard: { mode: "problems only" } }, repoPath, fresh)).toBe(true);
      expect(statSync(fresh).mode & 0o777).toBe(0o600);
      expect(statSync(dirname(fresh)).mode & 0o777).toBe(0o700);
    },
  );
});

describe("a repository saved under another spelling of its path", () => {
  test("keeps its one entry: read, written, given prompts and removed there", () => {
    const repo = makeTempDir("spelling-repo");
    // The same folder written another way: on Windows in another case (`C:\Code\Shop` opened as `c:\code\shop`).
    const saved = `${process.platform === "win32" ? repo.toUpperCase() : repo}/`;
    const path = makeTempConfig("spelling", { repos: { [saved]: { theme: "nord" } } });
    expect(resolveConfigInfo(repo, path).hasRepoOverrides).toBe(true);
    expect(loadConfig(repo, path).config).toEqual({ theme: "nord" });
    expect(loadConfigs([repo], path).get(repo)).toEqual({ theme: "nord" });
    expect(writeConfig({ pageSize: 300 }, repo, path)).toBe(true);
    expect(writeCopyPrompts(repo, { kind: "scope", scope: "repository" }, path)).toBe(true);
    const written = JSON.parse(readFileSync(path, "utf-8"));
    expect(Object.keys(written.repos)).toEqual([saved]);
    expect(written.repos[saved]).toMatchObject({ theme: "nord", pageSize: 300, copyPromptScope: "repository" });
    expect(loadCopyPrompts(repo, path).scope).toBe("repository");
    expect(removeRepoConfig(repo, path)).toBe(true);
    expect(JSON.parse(readFileSync(path, "utf-8"))).toEqual({});
  });
});
