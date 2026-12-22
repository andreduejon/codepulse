/** The settings document without a file: reading a repository's settings, changing and removing them, the defaults. */
import { expect, test } from "bun:test";
import { githubProvider } from "../github/definition";
import { jenkinsProvider } from "../jenkins/definition";
import { openShiftProvider } from "../openshift/definition";
import { snykProvider } from "../snyk/definition";
import {
  defaultConfig,
  hasRepoSettings,
  knownReposIn,
  missingDefaults,
  repoKeyIn,
  repoSettingsIn,
  validateConfig,
  withoutRepoSettings,
  withRepoSettings,
} from "./config";
import { settingsChanges } from "./provider-section";

const PROVIDERS = [githubProvider, jenkinsProvider, openShiftProvider, snykProvider];

const document = {
  other: "kept",
  repos: {
    "/repo/a": { group: "shop", appName: "web", pageSize: 50, unknown: true },
    "/repo/b": { pageSize: "many" },
  },
};

test("a repository's settings are checked: what is wrong is left out and named", () => {
  const warnings: string[] = [];
  expect(repoSettingsIn(document, "/repo/a", "file", warnings, PROVIDERS)).toEqual({
    group: "shop",
    appName: "web",
    pageSize: 50,
  });
  expect(warnings).toEqual([]);
  expect(repoSettingsIn(document, "/repo/b", "file", warnings, PROVIDERS)).toEqual({});
  expect(warnings).toHaveLength(1);
  expect(repoSettingsIn(document, "/repo/none", "file", warnings, PROVIDERS)).toEqual({});
  expect(hasRepoSettings(document, "/repo/a")).toBe(true);
  expect(hasRepoSettings(document, "/repo/none")).toBe(false);
});

test("the known repositories carry their group and app name", () => {
  expect(knownReposIn(document, "file", [])).toEqual([
    { path: "/repo/a", group: "shop", appName: "web" },
    { path: "/repo/b" },
  ]);
});

test("an empty group or app name removes it, so it stays gone after a reload", () => {
  const next = withRepoSettings(document, "/repo/a", { group: "", appName: "" });
  expect(knownReposIn(next, "file", [])).toEqual([{ path: "/repo/a" }, { path: "/repo/b" }]);
});

test("writing a repository's settings keeps its other fields and everything else in the document", () => {
  const next = withRepoSettings(document, "/repo/a", { pageSize: 100 });
  expect(next.other).toBe("kept");
  expect((next.repos as Record<string, unknown>)["/repo/a"]).toEqual({
    group: "shop",
    appName: "web",
    pageSize: 100,
    unknown: true,
  });
  expect(document.repos["/repo/a"].pageSize).toBe(50);
  expect(withRepoSettings({}, "/repo/new", { theme: "nord" })).toEqual({ repos: { "/repo/new": { theme: "nord" } } });
});

test("removing the last repository removes `repos`", () => {
  const once = withoutRepoSettings(document, "/repo/a");
  expect(Object.keys(once.repos as object)).toEqual(["/repo/b"]);
  expect(withoutRepoSettings(once, "/repo/b")).toEqual({ other: "kept" });
});

test("on Windows a repository saved as C:\\Code\\Shop and opened as c:\\code\\shop keeps its one entry", () => {
  const saved = { repos: { "C:\\Code\\Shop": { theme: "nord" }, "C:\\Code\\Web": {} } };
  const key = repoKeyIn(saved, "c:\\code\\shop", true);
  expect(key).toBe("C:\\Code\\Shop");
  expect(hasRepoSettings(saved, key)).toBe(true);
  expect(repoSettingsIn(saved, key, "file", [], PROVIDERS)).toEqual({ theme: "nord" });
  expect(Object.keys(withRepoSettings(saved, key, { pageSize: 100 }).repos as object)).toEqual([
    "C:\\Code\\Shop",
    "C:\\Code\\Web",
  ]);
  expect(Object.keys(withoutRepoSettings(saved, key).repos as object)).toEqual(["C:\\Code\\Web"]);
  // Its own key first; a new one as it is opened; on POSIX a letter's case is another folder.
  expect(repoKeyIn({ repos: { ...saved.repos, "c:\\code\\shop": {} } }, "c:\\code\\shop", true)).toBe("c:\\code\\shop");
  expect(repoKeyIn(saved, "D:\\shop", true)).toBe("D:\\shop");
  expect(repoKeyIn({ repos: { "/Code/Shop": {} } }, "/code/shop", false)).toBe("/code/shop");
});

test("the missing defaults never name a setting the repository has", () => {
  const missing = missingDefaults({ pageSize: 50, providers: { snyk: { enabled: true } } }, PROVIDERS);
  expect(missing?.pageSize).toBeUndefined();
  expect(missing?.theme).toBe(defaultConfig().theme);
  expect(missing?.providers?.snyk?.enabled).toBeUndefined();
  expect(missing?.providers?.snyk?.tokenEnvVar).toBe(defaultConfig(PROVIDERS).providers.snyk?.tokenEnvVar);
});

test("a provider's changed settings: what changed, and a field emptied as cleared (null), nothing else", () => {
  const before: { enabled: boolean; tokenEnvVar: string; trustedEnterpriseHost?: string } = {
    enabled: true,
    tokenEnvVar: "GITHUB_TOKEN",
    trustedEnterpriseHost: "ghe.example.com",
  };
  expect(settingsChanges(before, { ...before, trustedEnterpriseHost: undefined })).toEqual({
    trustedEnterpriseHost: null,
  });
  expect(settingsChanges(before, { ...before, enabled: false })).toEqual({ enabled: false });
  expect(settingsChanges(before, before)).toEqual({});
  // Arrays and objects compare by content: the same jobs again is no change.
  const jobs = { jobs: [{ url: "https://ci.example.com/job/a" }] };
  expect(settingsChanges(jobs, { jobs: [{ url: "https://ci.example.com/job/a" }] })).toEqual({});
});

test("several wrong values warn in the order the section lists them, as before", () => {
  const warnings: string[] = [];
  validateConfig(
    {
      providers: {
        github: { enabled: 1, tokenEnvVar: 1, trustedEnterpriseHost: 1 },
        snyk: { enabled: 1, tokenEnvVar: 1, autoScanBranches: 1 },
      },
    },
    "file",
    warnings,
    PROVIDERS,
  );
  expect(warnings.map(warning => /"providers\.(\w+\.\w+)"/.exec(warning)?.[1])).toEqual([
    "github.enabled",
    "github.tokenEnvVar",
    "github.trustedEnterpriseHost",
    "snyk.enabled",
    "snyk.tokenEnvVar",
    "snyk.autoScanBranches",
  ]);
});
