import { describe, expect, it, test } from "bun:test";
import type { GitHubSettings as GitHubMenuConfig } from "../src/core/github/definition";
import type { JenkinsSettings as JenkinsMenuConfig } from "../src/core/jenkins/definition";
import type { OpenShiftSettings as OpenShiftMenuConfig } from "../src/core/openshift/definition";
import type { SnykSettings as SnykMenuConfig } from "../src/core/snyk/service";
import { buildDashboardItems } from "../src/tui/hooks/menu-dashboard-items";
import {
  isOptionalRepoMetadataValid,
  optionalRepoMetadataValue,
  preferenceItem,
  relativeAgeLabel,
} from "../src/tui/hooks/use-menu-items";
import { buildGitHubProviderItems } from "../src/tui/providers/github-actions/menu-items";
import { buildJenkinsProviderItems } from "../src/tui/providers/jenkins/menu-items";
import { buildOpenShiftProviderItems } from "../src/tui/providers/openshift/menu-items";
import { buildSnykProviderItems } from "../src/tui/providers/snyk/menu-items";
import {
  draftPreferenceStore,
  REPOSITORY_PREFERENCES,
  type RepositoryPreferences,
} from "../src/tui/settings/repository-preferences";
import { BUILT_IN_PROVIDERS } from "./test-helpers";

const TOKENS_SET = { isSet: () => true, failure: () => null };
const BASE_GH: GitHubMenuConfig = {
  enabled: true,
  tokenEnvVar: "GITHUB_TOKEN",
  trustedEnterpriseHost: undefined,
  fetchDepth: 20,
  cacheLimit: 200,
  autoRefreshSeconds: 120,
};
const BASE_JK: JenkinsMenuConfig = {
  enabled: true,
  username: "user",
  tokenEnvVar: "JENKINS_TOKEN",
  fetchDepth: 20,
  cacheLimit: 200,
  autoRefreshSeconds: 120,
  jobs: [],
};
const BASE_OS: OpenShiftMenuConfig = {
  enabled: true,
  serverUrl: "https://api.example.com:6443",
  consoleUrl: "",
  tokenEnvVar: "OPENSHIFT_TOKEN",
  namespaces: [],
  commitShaAnnotation: "dev/commit-sha",
  cacheLimit: 200,
  fetchDepth: 20,
  autoRefreshSeconds: 120,
};
const BASE_SNYK: SnykMenuConfig = {
  enabled: true,
  tokenEnvVar: "SNYK_TOKEN",
  autoScanBranches: [],
  maxCachedScans: 200,
  staleAfterDays: 7,
};

type Item = ReturnType<typeof buildGitHubProviderItems>[number];
const findItem = <K extends Item["kind"]>(items: Item[], kind: K, label: string): Extract<Item, { kind: K }> => {
  const item = items.find((e): e is Extract<Item, { kind: K }> => e.kind === kind && "label" in e && e.label === label);
  if (!item) throw new Error(`Missing ${kind} "${label}"`);
  return item;
};

describe("buildDashboardItems", () => {
  it("shows only Enabled when off, and offers Time window when on", () => {
    const saved: unknown[] = [];
    const off = buildDashboardItems({ enabled: false, windowDays: 7, mode: "most recent" }, next => saved.push(next));
    expect(off.map(i => ("label" in i ? i.label : ""))).toEqual(["Dashboard", "Enabled"]);
    const toggle = findItem(off, "toggle", "Enabled");
    expect(toggle.get()).toBe(false);
    toggle.set(true);
    expect(saved).toEqual([{ enabled: true, windowDays: 7, mode: "most recent" }]);

    const savedOn: unknown[] = [];
    const on = buildDashboardItems({ enabled: true, windowDays: 7, mode: "problems first" }, next =>
      savedOn.push(next),
    );
    expect(on.map(i => ("label" in i ? i.label : ""))).toEqual(["Dashboard", "Enabled", "Time window"]);
    const win = findItem(on, "cycle", "Time window");
    expect(win.options).toEqual(["1d", "3d", "7d", "10d", "30d"]);
    expect(win.get()).toBe("7d");
    win.set("10d");
    expect(savedOn).toEqual([{ enabled: true, windowDays: 10, mode: "problems first" }]);
  });
});

describe("preferenceItem", () => {
  const VIEWS = ["dashboard", "git", "jenkins"].map(id => ({ id, name: BUILT_IN_PROVIDERS.displayName(id as never) }));
  const startIn = REPOSITORY_PREFERENCES.find(d => d.key === "startView");
  const startInItem = (startView: string) => {
    let preferences = { startView } as RepositoryPreferences;
    const written: unknown[] = [];
    const store = draftPreferenceStore(
      () => preferences,
      (key, value) => {
        preferences = { ...preferences, [key]: value };
      },
    );
    if (!startIn) throw new Error("expected Start in");
    const item = preferenceItem(startIn, store, { themes: [], startViews: VIEWS }, c => written.push(c));
    if (item.kind !== "cycle") throw new Error("expected a cycle item");
    return { item, written, preferences: () => preferences };
  };

  it("Start in offers enabled views, saves choice, and falls back to Git when disabled", () => {
    const { item, written, preferences } = startInItem("jenkins");
    expect(item.label).toBe("Start in");
    expect(item.options).toEqual(["Dashboard", "Git", "Jenkins"]);
    expect(item.get()).toBe("Jenkins");
    item.set("Dashboard");
    expect(preferences().startView).toBe("dashboard");
    expect(written).toEqual([{ startView: "dashboard" }]);
    expect(startInItem("snyk").item.get()).toBe("Git");
  });

  it("lists repository preferences in order with explanations", () => {
    expect(REPOSITORY_PREFERENCES.map(d => d.label)).toEqual([
      "Colour theme",
      "Start in",
      "Page size",
      "Show all branches",
      "Auto refresh",
      "Auto fetch",
      "Auto fast-forward",
      "Tooltips",
      "Tooltip delay",
    ]);
    for (const d of REPOSITORY_PREFERENCES) expect(d.explanation.length).toBeGreaterThan(0);
  });
});

describe("buildGitHubProviderItems", () => {
  it.each([
    ["github.com (disabled toggle)", BASE_GH, "https://github.com/owner/repo.git", "github.com", true, true],
    ["untrusted enterprise host", BASE_GH, "https://ghe.example.com/owner/repo.git", "ghe.example.com", false, false],
    [
      "trusted enterprise host",
      { ...BASE_GH, trustedEnterpriseHost: "ghe.example.com" },
      "https://ghe.example.com/owner/repo.git",
      "ghe.example.com",
      true,
      false,
    ],
  ])("%s", (_l, cfg, remote, host, value, disabled) => {
    const items = buildGitHubProviderItems(cfg, remote, TOKENS_SET);
    expect(findItem(items, "info", "Host").get()).toBe(host);
    const allow = findItem(items, "toggle", "Allow host");
    expect(allow.get()).toBe(value);
    expect(allow.disabled?.()).toBe(disabled);
  });

  it("toggle setter stores enterprise host and cycles fetch/cache/refresh", () => {
    let changed = BASE_GH;
    let persisted = BASE_GH;
    const gheItems = buildGitHubProviderItems(
      BASE_GH,
      "https://ghe.example.com/owner/repo.git",
      TOKENS_SET,
      c => (changed = c),
      c => (persisted = c),
    );
    findItem(gheItems, "toggle", "Allow host").set(true);
    expect(changed.trustedEnterpriseHost).toBe("ghe.example.com");
    expect(persisted.trustedEnterpriseHost).toBe("ghe.example.com");

    changed = BASE_GH;
    persisted = BASE_GH;
    const items = buildGitHubProviderItems(
      BASE_GH,
      "https://github.com/owner/repo.git",
      TOKENS_SET,
      c => (changed = c),
      c => (persisted = c),
    );
    const fetchSize = findItem(items, "cycle", "Fetch size");
    const cacheCount = findItem(items, "cycle", "Cache count");
    const autoRefresh = findItem(items, "cycle", "Auto refresh");
    fetchSize.set("10");
    expect(changed.fetchDepth).toBe(10);
    expect(fetchSize.options).toEqual(["10", "20", "50"]);
    expect(cacheCount.options).toEqual(["50", "100", "200", "500", "1000"]);
    for (const limit of [50, 100, 200, 500, 1000] as const) {
      cacheCount.set(String(limit));
      expect(changed.cacheLimit).toBe(limit);
      expect(persisted).toEqual(changed);
      expect(changed.fetchDepth).toBe(20);
    }
    autoRefresh.set("5m");
    expect(changed.autoRefreshSeconds).toBe(300);
  });
});

describe("buildOpenShiftProviderItems", () => {
  it("validates Server, Console, and namespaces, and cycles refresh/cache/fetch", () => {
    let changed = BASE_OS;
    let persisted = BASE_OS;
    const items = buildOpenShiftProviderItems(
      BASE_OS,
      n => (changed = n),
      n => (persisted = n),
    );
    const labels = items.map(i => ("label" in i ? i.label : ""));
    expect(labels.indexOf("Console")).toBe(labels.indexOf("Server") + 1);

    const server = findItem(items, "editable", "Server");
    expect(server.isDraftValid?.("https://api.example.com")).toBe(true);
    expect(server.isDraftValid?.("http://api.example.com")).toBe(false);

    const consoleField = findItem(items, "editable", "Console");
    expect(consoleField.valid?.()).toBeNull();
    expect(consoleField.isDraftValid?.("")).toBe(true);
    expect(consoleField.isDraftValid?.("https://console-openshift-console.apps.example.com")).toBe(true);
    expect(consoleField.isDraftValid?.("http://console.example.com")).toBe(false);
    consoleField.set(" https://console.example.com ");
    expect(changed.consoleUrl).toBe("https://console.example.com");
    consoleField.set("");
    expect(changed.consoleUrl).toBe("");

    const ns = findItem(items, "editable", "New namespace");
    expect(ns.isDraftValid?.("team-one")).toBe(true);
    expect(ns.isDraftValid?.("Bad_Name")).toBe(false);
    ns.set("Bad_Name");
    expect(changed.namespaces).toEqual([]);
    ns.set("team-one");
    expect(changed.namespaces).toEqual(["team-one"]);

    const refresh = findItem(items, "cycle", "Auto refresh");
    expect(refresh.options).toEqual(["off", "2m", "5m", "10m"]);
    expect(refresh.get()).toBe("2m");
    refresh.set("off");
    expect(changed.autoRefreshSeconds).toBe(0);
    refresh.set("10m");
    expect(changed.autoRefreshSeconds).toBe(600);

    const cacheCount = findItem(items, "cycle", "Cache count");
    const fetchSize = findItem(items, "cycle", "Fetch size");
    expect(cacheCount.options).toEqual(["50", "100", "200", "500", "1000"]);
    expect(fetchSize.options).toEqual(["10", "20", "50"]);
    for (const limit of [50, 100, 200, 500, 1000] as const) {
      cacheCount.set(String(limit));
      expect(changed.cacheLimit).toBe(limit);
      expect(persisted).toEqual(changed);
      expect(changed.fetchDepth).toBe(20);
    }
  });
});

describe("buildJenkinsProviderItems & buildSnykProviderItems", () => {
  it("Jenkins validates/adds jobs and cycles fetch size, cache count, and auto refresh", () => {
    const capture: { changed: JenkinsMenuConfig | null; persisted: JenkinsMenuConfig } = {
      changed: null,
      persisted: BASE_JK,
    };
    const items = buildJenkinsProviderItems(
      BASE_JK,
      c => {
        capture.changed = c;
      },
      c => {
        capture.persisted = c;
      },
    );
    const input = findItem(items, "editable", "New job");
    expect(input.isDraftValid?.("http://jenkins.example.com/job/foo")).toBe(false);
    expect(input.isDraftValid?.("https://user:token@jenkins.example.com/job/foo")).toBe(false);
    expect(input.isDraftValid?.("https://jenkins.example.com/job/service")).toBe(true);
    input.set("http://jenkins.example.com/job/foo");
    expect(capture.changed).toBeNull();
    input.set(" https://jenkins.example.com/job/service ");
    expect(capture.changed?.jobs).toEqual([{ url: "https://jenkins.example.com/job/service" }]);

    const fetchSize = findItem(items, "cycle", "Fetch size");
    const cacheCount = findItem(items, "cycle", "Cache count");
    const autoRefresh = findItem(items, "cycle", "Auto refresh");
    expect(fetchSize.get()).toBe("20");
    expect(fetchSize.options).toEqual(["10", "20", "50"]);
    fetchSize.set("10");
    expect(capture.changed?.fetchDepth).toBe(10);
    fetchSize.set("50");
    expect(capture.changed?.fetchDepth).toBe(50);
    expect(cacheCount.options).toEqual(["50", "100", "200", "500", "1000"]);
    for (const limit of [50, 100, 200, 500, 1000] as const) {
      cacheCount.set(String(limit));
      expect(capture.changed?.cacheLimit).toBe(limit);
      expect(capture.persisted).toEqual(capture.changed as JenkinsMenuConfig);
      expect(capture.changed?.fetchDepth).toBe(20);
    }
    expect(autoRefresh.options).toEqual(["off", "2m", "5m", "10m"]);
    autoRefresh.set("off");
    expect(capture.changed?.autoRefreshSeconds).toBe(0);
    autoRefresh.set("10m");
    expect(capture.changed?.autoRefreshSeconds).toBe(600);
  });

  it("Snyk cycles bounded cache options, staleAfterDays, and shows Last scan", () => {
    let changed = BASE_SNYK;
    let persisted = BASE_SNYK;
    const items = buildSnykProviderItems(
      BASE_SNYK,
      () => [],
      n => (changed = n),
      n => (persisted = n),
      () => "2m ago",
    );
    const cacheCount = findItem(items, "cycle", "Cache count");
    expect(cacheCount.get()).toBe("200");
    expect(cacheCount.options).toEqual(["50", "100", "200", "500", "1000"]);
    for (const limit of [50, 100, 200, 500, 1000] as const) {
      cacheCount.set(String(limit));
      expect(changed.maxCachedScans).toBe(limit);
      expect(persisted).toEqual(changed);
    }
    const staleAfter = findItem(items, "cycle", "Stale after");
    expect(staleAfter.get()).toBe("7d");
    expect(staleAfter.options).toEqual(["1d", "3d", "5d", "7d", "10d", "14d"]);
    staleAfter.set("1d");
    expect(persisted.staleAfterDays).toBe(1);
    expect(findItem(items, "info", "Last scan").get()).toBe("2m ago");
  });
});

describe("provider menu consistency & helpers", () => {
  it("validates optional repo metadata values", () => {
    expect(isOptionalRepoMetadataValid("")).toBe(true);
    expect(isOptionalRepoMetadataValid(" ".repeat(10))).toBe(true);
    expect(isOptionalRepoMetadataValid("x".repeat(64))).toBe(true);
    expect(isOptionalRepoMetadataValid("x".repeat(65))).toBe(false);
    expect(isOptionalRepoMetadataValid(`  ${"x".repeat(65)}  `)).toBe(false);
    expect(optionalRepoMetadataValue("  ")).toBeUndefined();
    expect(optionalRepoMetadataValue("  platform  ")).toBe("platform");
  });

  it("every Token row validates variable names and falls back to its default; duplicates are rejected", () => {
    const saved: string[] = [];
    for (const [items, fallback] of [
      [
        buildGitHubProviderItems(BASE_GH, "https://github.com/o/r.git", TOKENS_SET, c => saved.push(c.tokenEnvVar)),
        "GITHUB_TOKEN",
      ],
      [buildJenkinsProviderItems(BASE_JK, c => saved.push(c.tokenEnvVar)), "JENKINS_TOKEN"],
      [buildOpenShiftProviderItems(BASE_OS, c => saved.push(c.tokenEnvVar)), "OPENSHIFT_TOKEN"],
      [
        buildSnykProviderItems(
          BASE_SNYK,
          () => [],
          c => saved.push(c.tokenEnvVar),
        ),
        "SNYK_TOKEN",
      ],
    ] as const) {
      const token = findItem(items, "editable", "Token variable");
      expect(token.placeholder).toBe("Enter variable name…");
      expect(token.isDraftValid?.("MY TOKEN")).toBe(false);
      expect(token.isDraftValid?.("MY_TOKEN")).toBe(true);
      token.set("  ");
      expect(saved.at(-1)).toBe(fallback);
    }
    const ns = findItem(
      buildOpenShiftProviderItems({ ...BASE_OS, namespaces: ["team-a"] }),
      "editable",
      "New namespace",
    );
    expect(ns.isDraftValid?.("team-a")).toBe(false);
    expect(ns.isDraftValid?.("team-b")).toBe(true);
    const job = findItem(
      buildJenkinsProviderItems({ ...BASE_JK, jobs: [{ url: "https://jenkins.example.com/job/app/" }] }),
      "editable",
      "New job",
    );
    expect(job.isDraftValid?.("https://jenkins.example.com/job/app")).toBe(false);
    expect(job.isDraftValid?.("https://jenkins.example.com/job/other/")).toBe(true);
  });

  test("relativeAgeLabel and placeholder formatting", () => {
    const now = Date.now();
    expect(relativeAgeLabel(new Date(now + 22_325_948_000))).toBe("just now");
    expect(relativeAgeLabel(new Date(now - 5_000))).toBe("just now");
    expect(relativeAgeLabel(new Date(now - 90_000))).toBe("1m ago");
    expect(relativeAgeLabel(new Date(now - 3 * 3_600_000))).toBe("3h ago");

    const openShift = buildOpenShiftProviderItems({ ...BASE_OS, serverUrl: "" });
    const placeholders = openShift.flatMap(i =>
      i.kind === "editable" ? [[i.label, i.placeholder ?? ""] as const] : [],
    );
    expect(Object.fromEntries(placeholders)).toMatchObject({
      Server: "Enter server address…",
      Console: "Enter console address…",
    });
    for (const [, p] of placeholders) if (p) expect(p).toMatch(/^Enter [^.…]+…$/);
  });
});
