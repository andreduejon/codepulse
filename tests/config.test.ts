import { afterEach, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { getKnownRepoInfos, loadConfig, loadConfigs, resolveConfigInfo } from "../src/adapters/settings/config";
import { backfillRepoConfig, writeConfig } from "../src/adapters/settings/config-write";
import { clearDebugEvents, getDebugEvents } from "../src/core/debug-events";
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

const PROVIDERS = BUILT_IN_PROVIDERS.definitions;
const TEST_ROOT = mkdtempSync(join(tmpdir(), "codepulse-config-test-"));
const REPO = "/tmp/repo";

const makeTempDir = (name: string) => {
  const dir = join(TEST_ROOT, name);
  mkdirSync(dir, { recursive: true });
  return dir;
};
const makeTempConfig = (name: string, content: unknown) => {
  const path = join(makeTempDir(name), "config.json");
  writeFileSync(path, typeof content === "string" ? content : JSON.stringify(content, null, 2));
  return path;
};
const makeRepoConfig = (name: string, repoPath: string, repoConfig: Record<string, unknown>) =>
  makeTempConfig(name, { repos: { [resolve(repoPath)]: repoConfig } });
const loadRepo = (name: string, repoConfig: Record<string, unknown>, repoPath = REPO) => {
  const path = makeRepoConfig(name, repoPath, repoConfig);
  return { path, ...loadConfig(repoPath, path, PROVIDERS) };
};

afterEach(async () => removeFolder(TEST_ROOT));

describe("provider defaults & backfill", () => {
  test("disables all remote providers for new configs and backfill preserves explicit enabled values", () => {
    const providers = defaultConfig(PROVIDERS).providers;
    for (const id of ["github", "jenkins", "openshift"] as const) {
      expect(providers[id]?.enabled).toBe(false);
      expect(providers[id]?.cacheLimit).toBe(200);
    }
    expect(providers.snyk).toEqual({
      enabled: false,
      tokenEnvVar: "SNYK_TOKEN",
      autoScanBranches: [],
      maxCachedScans: 200,
      staleAfterDays: 7,
    });

    const configPath = makeRepoConfig("provider-enabled-preserved", REPO, {
      providers: {
        github: { enabled: true },
        jenkins: { enabled: true },
        openshift: { enabled: true },
        snyk: { enabled: true },
      },
    });
    backfillRepoConfig(REPO, configPath, PROVIDERS);
    const loaded = loadConfig(REPO, configPath, PROVIDERS).config.providers;
    for (const id of ["github", "jenkins", "openshift"] as const) {
      expect(loaded?.[id]?.cacheLimit).toBe(200);
      expect(loaded?.[id]?.enabled).toBe(true);
    }
    expect(loaded?.snyk).toEqual({
      enabled: true,
      tokenEnvVar: "SNYK_TOKEN",
      autoScanBranches: [],
      maxCachedScans: 200,
      staleAfterDays: 7,
    });
  });
});

describe("loadConfig", () => {
  test("round-trips every cache limit for all providers without widening fetch limits", () => {
    for (const limit of PROVIDER_CACHE_LIMIT_OPTIONS) {
      const configPath = makeRepoConfig(`cache-limits-${limit}`, REPO, {});
      const providers: CodepulseConfig["providers"] = {
        github: { cacheLimit: limit, fetchDepth: 10 },
        jenkins: { cacheLimit: limit, fetchDepth: 20, graphBuildLimit: 50 },
        openshift: { cacheLimit: limit, fetchDepth: 50 },
        snyk: { maxCachedScans: limit },
      };
      expect(writeConfig({ providers }, REPO, configPath)).toBe(true);
      expect(loadConfig(REPO, configPath, PROVIDERS)).toEqual({ config: { providers }, warnings: [] });
      backfillRepoConfig(REPO, configPath, PROVIDERS);
      const backfilled = loadConfig(REPO, configPath, PROVIDERS).config.providers;
      expect(backfilled?.github?.cacheLimit).toBe(limit);
      expect(backfilled?.jenkins?.cacheLimit).toBe(limit);
      expect(backfilled?.openshift?.cacheLimit).toBe(limit);
      expect(backfilled?.snyk?.maxCachedScans).toBe(limit);
    }
  });

  test("rejects larger cache choices for fetchDepth/graphBuildLimit and invalid cache limits", () => {
    for (const limit of [100, 200, 500] as const) {
      const { path, config, warnings } = loadRepo(`fetch-limit-${limit}`, {
        providers: {
          github: { cacheLimit: limit, fetchDepth: limit },
          jenkins: { cacheLimit: limit, fetchDepth: limit, graphBuildLimit: limit },
          openshift: { cacheLimit: limit, fetchDepth: limit },
          snyk: { maxCachedScans: limit },
        },
      });
      expect(config.providers).toEqual({
        github: { cacheLimit: limit },
        jenkins: { cacheLimit: limit },
        openshift: { cacheLimit: limit },
        snyk: { maxCachedScans: limit },
      });
      expect(warnings).toHaveLength(4);
      for (const f of ["github.fetchDepth", "jenkins.fetchDepth", "jenkins.graphBuildLimit", "openshift.fetchDepth"])
        expect(warnings).toContain(`${path} [repos]: "providers.${f}" must be one of 10, 20, 50, ignoring`);
    }
    for (const limit of [0, 30, 501, 2000, "100"]) {
      const { path, config, warnings } = loadRepo(`invalid-cache-limit-${limit}`, {
        providers: {
          github: { cacheLimit: limit },
          jenkins: { cacheLimit: limit },
          openshift: { cacheLimit: limit },
          snyk: { maxCachedScans: limit },
        },
      });
      expect(config.providers).toEqual({ github: {}, jenkins: {}, openshift: {}, snyk: {} });
      expect(warnings).toHaveLength(4);
      for (const f of ["github.cacheLimit", "jenkins.cacheLimit", "openshift.cacheLimit", "snyk.maxCachedScans"])
        expect(warnings).toContain(
          `${path} [repos]: "providers.${f}" must be one of 50, 100, 200, 500, 1000, ignoring`,
        );
    }
  });

  test.each([
    ["missing file", () => join(makeTempDir("no-config"), "config.json"), false],
    ["global top-level fields ignored", () => makeTempConfig("global", { theme: "gruvbox", pageSize: 100 }), false],
    ["invalid JSON", () => makeTempConfig("bad-json", "not json!!!"), true],
    ["array config", () => makeTempConfig("array-config", "[1, 2, 3]"), true],
    ["null config", () => makeTempConfig("null-config", "null"), true],
    [
      "repo miss",
      () => makeTempConfig("repo-miss", { theme: "gruvbox", repos: { "/some/other/repo": { pageSize: 999 } } }),
      false,
    ],
    ["repos not an object", () => makeTempConfig("repos-bad", { theme: "nord", repos: "invalid" }), false],
    [
      "repo entry not an object",
      () => makeTempConfig("entry-bad", { theme: "nord", repos: { [resolve(REPO)]: "not an object" } }),
      false,
    ],
  ])("returns empty config for %s", (_l, make, expectWarn) => {
    const { config, warnings } = loadConfig(REPO, make(), PROVIDERS);
    expect(config).toEqual({});
    if (expectWarn) expect(warnings.length).toBeGreaterThan(0);
  });

  test.each([
    [
      "full valid fields",
      {
        group: "platform",
        appName: "API Gateway",
        theme: "catppuccin-latte",
        pageSize: 500,
        branch: "develop",
        showAllBranches: false,
        autoRefreshSeconds: 10,
        autoFetchSeconds: 60,
      },
      {
        group: "platform",
        appName: "API Gateway",
        theme: "catppuccin-latte",
        pageSize: 500,
        branch: "develop",
        showAllBranches: false,
        autoRefreshSeconds: 10,
        autoFetchSeconds: 60,
      },
    ],
    [
      "trimmed grouping fields",
      { group: "  e-ant  ", appName: "  e/ant Frontend  " },
      { group: "e-ant", appName: "e/ant Frontend" },
    ],
    ["blank grouping fields", { group: "   ", appName: "" }, {}],
    [
      "zero refresh & fetch",
      { autoRefreshSeconds: 0, autoFetchSeconds: 0 },
      { autoRefreshSeconds: 0, autoFetchSeconds: 0 },
    ],
    ["unknown keys ignored", { theme: "nord", unknownKey: true, foo: "bar" }, { theme: "nord" }],
    [
      "mixed valid and invalid",
      { theme: "dracula", pageSize: -1, branch: "main", showAllBranches: 42 },
      { theme: "dracula", branch: "main" },
    ],
    [
      "trusted enterprise host",
      { providers: { github: { trustedEnterpriseHost: "ghe.example.com" } } },
      { providers: { github: { trustedEnterpriseHost: "ghe.example.com" } } },
    ],
    [
      "Jenkins jobs",
      {
        providers: {
          jenkins: {
            jobs: [
              { url: "https://jenkins.example.com/job/direct" },
              { url: "https://jenkins.example.com/job/service", label: "Service" },
            ],
          },
        },
      },
      {
        providers: {
          jenkins: {
            jobs: [
              { url: "https://jenkins.example.com/job/direct" },
              { url: "https://jenkins.example.com/job/service", label: "Service" },
            ],
          },
        },
      },
    ],
    [
      "Jenkins graphBuildLimit → fetchDepth",
      { providers: { jenkins: { graphBuildLimit: 50 } } },
      { providers: { jenkins: { graphBuildLimit: 50, fetchDepth: 50 } } },
    ],
    [
      "Jenkins fetchDepth wins",
      { providers: { jenkins: { graphBuildLimit: 50, fetchDepth: 10 } } },
      { providers: { jenkins: { graphBuildLimit: 50, fetchDepth: 10 } } },
    ],
    [
      "GitHub & Jenkins knobs",
      {
        providers: {
          github: { fetchDepth: 10, cacheLimit: 50, autoRefreshSeconds: 600 },
          jenkins: { fetchDepth: 10, cacheLimit: 50, autoRefreshSeconds: 0 },
        },
      },
      {
        providers: {
          github: { fetchDepth: 10, cacheLimit: 50, autoRefreshSeconds: 600 },
          jenkins: { fetchDepth: 10, cacheLimit: 50, autoRefreshSeconds: 0 },
        },
      },
    ],
    [
      "OpenShift autoRefreshSeconds",
      { providers: { openshift: { autoRefreshSeconds: 300 } } },
      { providers: { openshift: { autoRefreshSeconds: 300 } } },
    ],
  ])("loads %s", (label, input, expected) => {
    expect(loadRepo(label.replace(/\W+/g, "-"), input).config).toEqual(expected);
  });

  test("validates and warns on invalid provider, grouping, and oversized fields", () => {
    const oversized = loadRepo("oversized-group", { group: "g".repeat(65), appName: "a".repeat(65) });
    expect(oversized.config).toEqual({});
    expect(oversized.warnings.some(w => w.includes('"group"'))).toBe(true);
    expect(oversized.warnings.some(w => w.includes('"appName"'))).toBe(true);

    const badJenkins = loadRepo("jenkins-insecure", {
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
    expect(badJenkins.config.providers?.jenkins?.jobs).toEqual([{ url: "https://jenkins.example.com/job/ok" }]);
    expect(badJenkins.warnings.filter(w => w.includes("providers.jenkins.jobs"))).toHaveLength(2);

    const osValid = loadRepo("os-valid", {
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
    expect(osValid.config.providers?.openshift).toEqual({
      serverUrl: "https://api.example.com:6443",
      consoleUrl: "https://console.example.com",
      tokenEnvVar: "T".repeat(255),
      commitShaAnnotation: "A".repeat(255),
      namespaces: ["team-one"],
    });
    expect(osValid.warnings.filter(w => w.includes("providers.openshift.namespaces"))).toHaveLength(2);

    const osBad = loadRepo("os-bad", {
      providers: {
        openshift: {
          serverUrl: "http://api.example.com",
          consoleUrl: "http://console.example.com",
          tokenEnvVar: "T".repeat(256),
          commitShaAnnotation: "A".repeat(256),
          autoRefreshSeconds: 30,
        },
      },
    });
    expect(osBad.config.providers?.openshift).toEqual({});
    expect(osBad.warnings.filter(w => w.includes("providers.openshift"))).toHaveLength(5);
    expect(osBad.warnings.some(w => w.includes('"providers.openshift.consoleUrl" must be a valid HTTPS URL'))).toBe(
      true,
    );

    const snykNorm = loadRepo("snyk-norm", {
      providers: {
        snyk: {
          enabled: true,
          tokenEnvVar: " CUSTOM_SNYK_TOKEN ",
          autoScanBranches: [" main ", "release/1", "main", " ", 42, "x".repeat(256)],
          maxCachedScans: 50,
        },
      },
    });
    expect(snykNorm.config.providers?.snyk).toEqual({
      enabled: true,
      tokenEnvVar: "CUSTOM_SNYK_TOKEN",
      autoScanBranches: ["main", "release/1"],
      maxCachedScans: 50,
    });
    expect(snykNorm.warnings.filter(w => w.includes("providers.snyk.autoScanBranches"))).toHaveLength(2);

    const snykBad = loadRepo("snyk-bad", {
      providers: {
        snyk: { enabled: "yes", tokenEnvVar: "T".repeat(256), autoScanBranches: "main", maxCachedScans: 30 },
      },
    });
    expect(snykBad.config.providers?.snyk).toEqual({});
    expect(snykBad.warnings.filter(w => w.includes("providers.snyk"))).toHaveLength(4);

    const badHost = loadRepo("bad-host", {
      providers: { github: { trustedEnterpriseHost: "https://bad.example.com" } },
    });
    expect(badHost.config.providers?.github?.trustedEnterpriseHost).toBeUndefined();
    expect(badHost.warnings.some(w => w.includes("providers.github.trustedEnterpriseHost"))).toBe(true);

    const overText = loadRepo("over-text", {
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
    expect(overText.config.theme).toBeUndefined();
    expect(overText.config.branch).toBeUndefined();
    expect(overText.config.providers?.github?.tokenEnvVar).toBeUndefined();
    expect(overText.config.providers?.jenkins).toEqual({ jobs: [] });
    expect(overText.warnings.length).toBeGreaterThanOrEqual(5);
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
    const { config: result, warnings } = loadRepo(`bad-${field}`, config);
    expect(result[field]).toBeUndefined();
    if (hasWarning) expect(warnings.length).toBeGreaterThan(0);
  });

  test("reads only from repos[path], ignoring global top-level", () => {
    const repoPath = "/tmp/my-repo";
    const path = makeTempConfig("repo-overrides", {
      theme: "catppuccin-mocha",
      pageSize: 200,
      repos: { [resolve(repoPath)]: { pageSize: 500, branch: "develop" } },
    });
    expect(loadConfig(repoPath, path, PROVIDERS).config).toEqual({ pageSize: 500, branch: "develop" });
  });
});

test("loadConfigs gives each repository's settings from one read, as loadConfig gives them", () => {
  const path = makeTempConfig("many", {
    repos: {
      [resolve("/code/a")]: { group: "shop", providers: { jenkins: { enabled: true, username: "ci-bot" } } },
      [resolve("/code/b")]: { group: "other" },
    },
  });
  const many = loadConfigs(["/code/a", "/code/b", "/code/none"], path, PROVIDERS);
  for (const p of ["/code/a", "/code/b", "/code/none"])
    expect(many.get(p)).toEqual(loadConfig(p, path, PROVIDERS).config);
});

describe("mergeOptions", () => {
  test.each<[string, CodepulseConfig, Record<string, unknown>]>([
    [
      "all defaults",
      {},
      {
        repoPath: "/repo",
        branch: undefined,
        all: true,
        maxCount: DEFAULT_MAX_COUNT,
        themeName: "codepulse-original",
        autoRefreshInterval: DEFAULT_AUTO_REFRESH_INTERVAL,
        autoFetchInterval: 0,
      },
    ],
    [
      "config values",
      {
        theme: "gruvbox",
        pageSize: 300,
        branch: "develop",
        showAllBranches: false,
        autoRefreshSeconds: 10,
        autoFetchSeconds: 60,
      },
      {
        branch: "develop",
        all: false,
        maxCount: 300,
        themeName: "gruvbox",
        autoRefreshInterval: 10000,
        autoFetchInterval: 60000,
      },
    ],
    ["showAllBranches=true", { showAllBranches: true }, { all: true, branch: undefined }],
    ["showAllBranches=false", { showAllBranches: false }, { all: false, branch: undefined }],
    ["branch implies all=false", { branch: "main", showAllBranches: true }, { branch: "main", all: false }],
    ["branch alone", { branch: "release" }, { branch: "release", all: false }],
    [
      "zero intervals",
      { autoRefreshSeconds: 0, autoFetchSeconds: 0 },
      { autoRefreshInterval: 0, autoFetchInterval: 0 },
    ],
  ])("%s", (_label, cfg, expected) => {
    expect(mergeOptions({ repoPath: "/repo" }, cfg)).toMatchObject(expected);
  });
});

describe("getKnownRepoInfos & resolveConfigInfo", () => {
  test("returns trimmed repo grouping metadata and drops invalid values", () => {
    const a = "/tmp/repo-a";
    expect(getKnownRepoInfos(makeRepoConfig("known-ok", a, { group: " platform ", appName: " API Gateway " }))).toEqual(
      [{ path: resolve(a), group: "platform", appName: "API Gateway" }],
    );
    expect(getKnownRepoInfos(makeRepoConfig("known-bad", a, { group: "g".repeat(65), appName: "" }))).toEqual([
      { path: resolve(a) },
    ]);
  });

  test.each([
    [
      "missing file",
      () => join(makeTempDir("res-miss"), "config.json"),
      { globalExists: false, hasRepoOverrides: false },
    ],
    [
      "exists without repos",
      () => makeTempConfig("res-exists", { theme: "nord" }),
      { globalExists: true, hasRepoOverrides: false },
    ],
    [
      "has repo overrides",
      () => makeTempConfig("res-repo", { repos: { [resolve(REPO)]: { pageSize: 500 } } }),
      { globalExists: true, hasRepoOverrides: true },
    ],
    [
      "other repo only",
      () => makeTempConfig("res-other", { repos: { "/some/other/repo": { pageSize: 100 } } }),
      { globalExists: true, hasRepoOverrides: false },
    ],
    [
      "repos not an object",
      () => makeTempConfig("res-bad-repos", { repos: "invalid" }),
      { globalExists: true, hasRepoOverrides: false },
    ],
    [
      "corrupt JSON",
      () => makeTempConfig("res-corrupt", "not json!!!"),
      { globalExists: true, hasRepoOverrides: false },
    ],
  ])("resolveConfigInfo: %s", (_l, make, expected) => {
    const path = make();
    expect(resolveConfigInfo(REPO, path)).toMatchObject({ globalPath: path, ...expected });
  });
});

describe("dashboard, startView, autoFastForward & tooltips", () => {
  test("dashboard settings round-trip, ignore invalid values, and drop legacy knotMinutes on write", () => {
    const path = makeRepoConfig("dash-rt", REPO, { providers: { github: { enabled: true } } });
    expect(writeConfig({ dashboard: { windowDays: 10, mode: "problems first" } }, REPO, path)).toBe(true);
    expect(writeConfig({ dashboard: { mode: "problems only" } }, REPO, path)).toBe(true);
    expect(loadConfig(REPO, path, PROVIDERS)).toEqual({
      config: { dashboard: { windowDays: 10, mode: "problems only" }, providers: { github: { enabled: true } } },
      warnings: [],
    });
    expect(writeConfig({ dashboard: { enabled: false } }, REPO, path)).toBe(true);
    expect(loadConfig(REPO, path, PROVIDERS).config.dashboard).toEqual({
      enabled: false,
      windowDays: 10,
      mode: "problems only",
    });

    const bad = loadRepo("dash-bad", { dashboard: { enabled: "yes", windowDays: 14, mode: "loudest first" } });
    expect(bad.config.dashboard).toEqual({});
    expect(bad.warnings).toHaveLength(3);
    expect(bad.warnings[0]).toContain('"dashboard.enabled" must be a boolean');
    expect(bad.warnings[2]).toContain('"dashboard.mode" must be one of most recent, problems first, problems only');

    const knots = makeRepoConfig("dash-knots", REPO, { dashboard: { windowDays: 3, knotMinutes: 60 } });
    expect(loadConfig(REPO, knots, PROVIDERS)).toEqual({ config: { dashboard: { windowDays: 3 } }, warnings: [] });
    expect(writeConfig({ dashboard: { mode: "problems first" } }, REPO, knots)).toBe(true);
    expect(readFileSync(knots, "utf-8")).not.toContain("knotMinutes");
  });

  test("startView round-trips, warns when invalid, and falls back to git when disabled", () => {
    const path = makeRepoConfig("start-view", REPO, {});
    expect(writeConfig({ startView: "dashboard" }, REPO, path)).toBe(true);
    expect(loadConfig(REPO, path, PROVIDERS)).toEqual({ config: { startView: "dashboard" }, warnings: [] });
    const bad = loadRepo("start-view-bad", { startView: "graph" });
    expect(bad.config.startView).toBeUndefined();
    expect(bad.warnings).toHaveLength(1);

    for (const [cfg, expected] of [
      [{}, "git"],
      [{ startView: "dashboard" }, "dashboard"],
      [{ startView: "dashboard", dashboard: { enabled: false } }, "git"],
      [{ startView: "jenkins", providers: { jenkins: { enabled: true } } }, "jenkins"],
      [{ startView: "jenkins", providers: { jenkins: { enabled: false } } }, "git"],
      [{ startView: "github-actions" }, "git"],
      [{ startView: "snyk", providers: { snyk: { enabled: true } } }, "snyk"],
      [{ startView: "openshift", providers: { openshift: { enabled: true } } }, "openshift"],
    ] as [CodepulseConfig, string][]) {
      expect(startViewFor(cfg, PROVIDERS)).toBe(expected);
    }
  });

  test("autoFastForward and tooltips defaults, round-trip, and validation", () => {
    expect(defaultConfig(PROVIDERS)).toMatchObject({ autoFastForward: false, tooltips: true, tooltipDelayMs: 500 });
    const path = makeRepoConfig("prefs-rt", REPO, {});
    expect(writeConfig({ autoFastForward: true, tooltips: false, tooltipDelayMs: 0 }, REPO, path)).toBe(true);
    expect(loadConfig(REPO, path, PROVIDERS)).toEqual({
      config: { autoFastForward: true, tooltips: false, tooltipDelayMs: 0 },
      warnings: [],
    });
    const bad = loadRepo("prefs-bad", { autoFastForward: "yes", tooltips: "no", tooltipDelayMs: -5 });
    expect(bad.config).toEqual({});
    expect(bad.warnings).toEqual([
      expect.stringContaining('"autoFastForward" must be a boolean'),
      expect.stringContaining('"tooltips" must be a boolean'),
      expect.stringContaining('"tooltipDelayMs" must be a non-negative number'),
    ]);
  });
});

describe("writeConfig", () => {
  test("clearing a provider setting removes it while omitted/undefined fields stay, and invalid raw fields survive backfill", () => {
    const configPath = join(makeTempDir("write-clear"), "config.json");
    const github = { enabled: true, tokenEnvVar: "GITHUB_TOKEN", trustedEnterpriseHost: "ghe.example.com" };
    expect(writeConfig({ providers: { github } }, REPO, configPath)).toBe(true);
    expect(loadConfig(REPO, configPath, PROVIDERS).config.providers?.github?.trustedEnterpriseHost).toBe(
      "ghe.example.com",
    );
    expect(writeConfig({ providers: { github: { trustedEnterpriseHost: null } } }, REPO, configPath)).toBe(true);
    const reloaded = loadConfig(REPO, configPath, PROVIDERS).config.providers?.github;
    expect(reloaded?.trustedEnterpriseHost).toBeUndefined();
    expect(reloaded?.enabled).toBe(true);
    expect(writeConfig({ providers: { github: { enabled: false, tokenEnvVar: undefined } } }, REPO, configPath)).toBe(
      true,
    );
    expect(loadConfig(REPO, configPath, PROVIDERS).config.providers?.github?.tokenEnvVar).toBe("GITHUB_TOKEN");

    const keepPath = join(makeTempDir("write-keep-invalid"), "config.json");
    const username = "u".repeat(256);
    expect(
      writeConfig(
        { providers: { github: { trustedEnterpriseHost: "https://ghe.example.com" }, jenkins: { username } } } as never,
        REPO,
        keepPath,
      ),
    ).toBe(true);
    expect(loadConfig(REPO, keepPath, PROVIDERS).warnings.length).toBeGreaterThan(0);
    backfillRepoConfig(REPO, keepPath, PROVIDERS);
    const file = JSON.parse(readFileSync(keepPath, "utf-8")).repos[resolve(REPO)].providers;
    expect(file.github.trustedEnterpriseHost).toBe("https://ghe.example.com");
    expect(file.jenkins.username).toBe(username);
    expect(Object.hasOwn(file.openshift, "consoleUrl")).toBe(false);
  });

  test("creates new files/parents, formats 2-space JSON, writes only defined fields, and replaces atomically", () => {
    const nested = join(makeTempDir("write-nested"), "deep", "nested", "config.json");
    expect(
      writeConfig(
        { group: "platform", appName: "API Gateway", theme: "nord", pageSize: 100, branch: "develop" },
        REPO,
        nested,
      ),
    ).toBe(true);
    expect(existsSync(nested)).toBe(true);
    const raw = readFileSync(nested, "utf-8");
    expect(raw).toContain('"theme": "nord"');
    expect(raw.endsWith("\n")).toBe(true);
    expect(JSON.parse(raw).repos[resolve(REPO)]).toEqual({
      group: "platform",
      appName: "API Gateway",
      theme: "nord",
      pageSize: 100,
      branch: "develop",
    });

    const dir = makeTempDir("write-atomic");
    const path = join(dir, "config.json");
    writeConfig({ theme: "nord" }, "/tmp/my-repo", path);
    writeConfig({ theme: "dracula" }, "/tmp/other-repo", path);
    expect(readdirSync(dir)).toEqual(["config.json"]);
    const content = JSON.parse(readFileSync(path, "utf-8"));
    expect(Object.keys(content.repos)).toHaveLength(2);
    expect(content.repos[resolve("/tmp/my-repo")]).toEqual({ theme: "nord" });
  });

  test("merges with existing top-level keys, other repos, and existing repo entries", () => {
    const path = makeTempConfig("write-merge", {
      customKey: "preserve-me",
      repos: { [resolve("/tmp/other-repo")]: { pageSize: 100 }, [resolve(REPO)]: { branch: "main", pageSize: 200 } },
    });
    expect(writeConfig({ theme: "catppuccin-mocha", pageSize: 500 }, REPO, path)).toBe(true);
    const content = JSON.parse(readFileSync(path, "utf-8"));
    expect(content.customKey).toBe("preserve-me");
    expect(content.repos[resolve("/tmp/other-repo")].pageSize).toBe(100);
    expect(content.repos[resolve(REPO)]).toEqual({ branch: "main", theme: "catppuccin-mocha", pageSize: 500 });
  });

  test.each([
    ["corrupt JSON", "not valid json!!!"],
    ["JSON array", "[1,2,3]"],
  ])("refuses to overwrite %s", (_l, raw) => {
    const path = makeTempConfig(`write-refuse-${_l.replace(/\s+/g, "-")}`, raw);
    const errorSpy = spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(writeConfig({ theme: "dracula" }, REPO, path)).toBe(false);
      expect(errorSpy).toHaveBeenCalledTimes(1);
    } finally {
      errorSpy.mockRestore();
    }
    expect(readFileSync(path, "utf-8")).toBe(raw);
  });

  test("round-trips general, Jenkins, Snyk (keeping unknown keys), and multi-repo configs", () => {
    const path = join(makeTempDir("write-rt"), "config.json");
    const general: CodepulseConfig = {
      theme: "catppuccin-latte",
      pageSize: 300,
      branch: "develop",
      showAllBranches: false,
      autoRefreshSeconds: 60,
      autoFetchSeconds: 120,
    };
    writeConfig(general, REPO, path);
    expect(loadConfig(REPO, path, PROVIDERS).config).toEqual(general);

    const jenkinsPath = join(makeTempDir("write-jk"), "config.json");
    const jk: CodepulseConfig = {
      providers: { jenkins: { jobs: [{ url: "https://jenkins.example.com/job/service", label: "Service" }] } },
    };
    writeConfig(jk, REPO, jenkinsPath);
    expect(loadConfig(REPO, jenkinsPath, PROVIDERS).config).toEqual(jk);

    const snykPath = makeRepoConfig("write-snyk", REPO, { providers: { snyk: { customKey: "preserve-me" } } });
    const snyk: CodepulseConfig = {
      providers: {
        snyk: {
          enabled: true,
          tokenEnvVar: "SNYK_API_TOKEN",
          autoScanBranches: ["main", "develop"],
          maxCachedScans: 50,
        },
      },
    };
    writeConfig(snyk, REPO, snykPath);
    expect(loadConfig(REPO, snykPath, PROVIDERS).config).toEqual(snyk);
    expect(JSON.parse(readFileSync(snykPath, "utf-8")).repos[resolve(REPO)].providers.snyk.customKey).toBe(
      "preserve-me",
    );

    const multi = join(makeTempDir("write-multi"), "config.json");
    writeConfig({ theme: "nord", pageSize: 200 }, "/tmp/repo-a", multi);
    writeConfig({ pageSize: 500, branch: "develop" }, "/tmp/repo-b", multi);
    expect(loadConfig("/tmp/repo-a", multi, PROVIDERS).config).toEqual({ theme: "nord", pageSize: 200 });
    expect(loadConfig("/tmp/repo-b", multi, PROVIDERS).config).toEqual({ pageSize: 500, branch: "develop" });
  });
});

test("config warnings go to Debug once", () => {
  clearDebugEvents();
  const { path, warnings } = loadRepo("warnings-debug", { dashboard: { enabled: "yes" } });
  expect(warnings).toHaveLength(1);
  reportConfigWarnings(warnings);
  reportConfigWarnings(loadConfig(REPO, path, PROVIDERS).warnings);
  expect(getDebugEvents().map(e => e.message)).toEqual(warnings);
  expect(getDebugEvents()[0]?.source).toBe("error");
  clearDebugEvents();
});

test.skipIf(process.platform === "win32")("written settings file and created folder are user-only (0600/0700)", () => {
  const path = makeTempConfig("permissions", {});
  expect(writeConfig({ dashboard: { mode: "problems only" } }, REPO, path)).toBe(true);
  expect(statSync(path).mode & 0o777).toBe(0o600);
  const fresh = join(makeTempDir("permissions-new"), "codepulse", "config.json");
  expect(writeConfig({ dashboard: { mode: "problems only" } }, REPO, fresh)).toBe(true);
  expect(statSync(fresh).mode & 0o777).toBe(0o600);
  expect(statSync(dirname(fresh)).mode & 0o777).toBe(0o700);
});
