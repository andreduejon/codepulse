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
} from "../src/tui/hooks/menu-repository-items";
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

/** The app's tokens with this provider's set up. */
const TOKENS_SET = { isSet: () => true, failure: () => null };

describe("buildDashboardItems, turned off", () => {
  it("is on by default; turned off it shows only Enabled, like a provider", () => {
    const saved: unknown[] = [];
    const items = buildDashboardItems({ enabled: false, windowDays: 7, mode: "most recent" }, next => saved.push(next));
    expect(items.map(item => ("label" in item ? item.label : ""))).toEqual(["Dashboard", "Enabled"]);
    const enabled = items[1];
    if (enabled?.kind !== "toggle") throw new Error("expected a toggle");
    expect(enabled.get()).toBe(false);
    enabled.set(true);
    expect(saved).toEqual([{ enabled: true, windowDays: 7, mode: "most recent" }]);
  });
});

describe("buildDashboardItems", () => {
  it("offers the time window and saves the next choice; the mode is the footer's, not the menu's", () => {
    const saved: unknown[] = [];
    const items = buildDashboardItems({ enabled: true, windowDays: 7, mode: "problems first" }, next =>
      saved.push(next),
    );
    expect(items.map(item => ("label" in item ? item.label : ""))).toEqual(["Dashboard", "Enabled", "Time window"]);
    const window = items[2];
    if (window?.kind !== "cycle") throw new Error("expected a cycle item");
    expect(window.options).toEqual(["1d", "3d", "7d", "10d", "30d"]);
    expect(window.get()).toBe("7d");
    window.set("10d");
    expect(saved).toEqual([{ enabled: true, windowDays: 10, mode: "problems first" }]);
  });
});

describe("preferenceItem", () => {
  const VIEWS = ["dashboard", "git", "jenkins"].map(id => ({ id, name: BUILT_IN_PROVIDERS.displayName(id as never) }));
  const startIn = REPOSITORY_PREFERENCES.find(definition => definition.key === "startView");
  /** Menu → Repository → Start in over these preferences: what it writes, and the preferences after. */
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
    const item = preferenceItem(startIn, store, { themes: [], startViews: VIEWS }, changes => written.push(changes));
    if (item.kind !== "cycle") throw new Error("expected a cycle item");
    return { item, written, preferences: () => preferences };
  };

  it("Start in offers the views that are turned on, and saves the chosen one", () => {
    const { item, written, preferences } = startInItem("jenkins");
    expect(item.label).toBe("Start in");
    expect(item.options).toEqual(["Dashboard", "Git", "Jenkins"]);
    expect(item.get()).toBe("Jenkins");
    item.set("Dashboard");
    expect(preferences().startView).toBe("dashboard");
    expect(written).toEqual([{ startView: "dashboard" }]);
  });

  it("Start in shows Git when the chosen view's provider is turned off, as codepulse starts there", () => {
    expect(startInItem("snyk").item.get()).toBe("Git");
  });

  it("the Menu's preferences are the definitions', in their order, each with its explanation", () => {
    const labels = REPOSITORY_PREFERENCES.map(definition => definition.label);
    expect(labels).toEqual([
      "Colour theme",
      "Start in",
      "Page size",
      "Show all branches",
      "Tall blocks",
      "Auto refresh",
      "Auto fetch",
      "Auto fast-forward",
      "Tooltips",
      "Tooltip delay",
    ]);
    for (const definition of REPOSITORY_PREFERENCES) expect(definition.explanation.length).toBeGreaterThan(0);
  });
});

describe("buildGitHubProviderItems", () => {
  const baseCfg: GitHubMenuConfig = {
    enabled: true,
    tokenEnvVar: "GITHUB_TOKEN",
    trustedEnterpriseHost: undefined,
    fetchDepth: 20,
    cacheLimit: 200,
    autoRefreshSeconds: 120,
  };

  it("shows host info and disabled allow-host toggle for github.com", () => {
    const items = buildGitHubProviderItems(baseCfg, "https://github.com/owner/repo.git", TOKENS_SET);
    const host = items.find(item => item.kind === "info" && item.label === "Host");
    const allowHost = items.find(item => item.kind === "toggle" && item.label === "Allow host");

    expect(host?.kind).toBe("info");
    if (host?.kind === "info") expect(host.get()).toBe("github.com");

    expect(allowHost?.kind).toBe("toggle");
    if (allowHost?.kind === "toggle") {
      expect(allowHost.get()).toBe(true);
      expect(allowHost.disabled?.()).toBe(true);
    }
  });

  it("shows off + enabled toggle for untrusted enterprise host", () => {
    const items = buildGitHubProviderItems(baseCfg, "https://ghe.example.com/owner/repo.git", TOKENS_SET);
    const allowHost = items.find(item => item.kind === "toggle" && item.label === "Allow host");

    expect(allowHost?.kind).toBe("toggle");
    if (allowHost?.kind === "toggle") {
      expect(allowHost.get()).toBe(false);
      expect(allowHost.disabled?.()).toBe(false);
    }
  });

  it("shows on for trusted enterprise host", () => {
    const items = buildGitHubProviderItems(
      { ...baseCfg, trustedEnterpriseHost: "ghe.example.com" },
      "https://ghe.example.com/owner/repo.git",
      TOKENS_SET,
    );
    const allowHost = items.find(item => item.kind === "toggle" && item.label === "Allow host");

    expect(allowHost?.kind).toBe("toggle");
    if (allowHost?.kind === "toggle") {
      expect(allowHost.get()).toBe(true);
      expect(allowHost.disabled?.()).toBe(false);
    }
  });

  it("toggle setter stores current enterprise host", () => {
    const capture: { changed: GitHubMenuConfig | null; persisted: GitHubMenuConfig | null } = {
      changed: null,
      persisted: null,
    };

    const items = buildGitHubProviderItems(
      baseCfg,
      "https://ghe.example.com/owner/repo.git",
      TOKENS_SET,
      cfg => {
        capture.changed = cfg;
      },
      cfg => {
        capture.persisted = cfg;
      },
    );
    const allowHost = items.find(item => item.kind === "toggle" && item.label === "Allow host");

    expect(allowHost?.kind).toBe("toggle");
    if (allowHost?.kind === "toggle") {
      allowHost.set(true);
    }

    expect(capture.changed).not.toBeNull();
    expect(capture.persisted).not.toBeNull();
    if (capture.changed == null || capture.persisted == null) throw new Error("expected callbacks");
    expect(capture.changed.trustedEnterpriseHost).toBe("ghe.example.com");
    expect(capture.persisted.trustedEnterpriseHost).toBe("ghe.example.com");
  });

  it("cycles fetch size, cache count, and auto refresh", () => {
    let changed = baseCfg;
    let persisted = baseCfg;
    const items = buildGitHubProviderItems(
      baseCfg,
      "https://github.com/owner/repo.git",
      TOKENS_SET,
      cfg => {
        changed = cfg;
      },
      cfg => {
        persisted = cfg;
      },
    );
    const fetchSize = items.find(item => item.kind === "cycle" && item.label === "Fetch size");
    const cacheCount = items.find(item => item.kind === "cycle" && item.label === "Cache count");
    const autoRefresh = items.find(item => item.kind === "cycle" && item.label === "Auto refresh");
    expect(fetchSize?.kind).toBe("cycle");
    expect(cacheCount?.kind).toBe("cycle");
    expect(autoRefresh?.kind).toBe("cycle");
    if (fetchSize?.kind !== "cycle" || cacheCount?.kind !== "cycle" || autoRefresh?.kind !== "cycle") return;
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
  it("validates HTTPS server and DNS namespaces", () => {
    const cfg: OpenShiftMenuConfig = {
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
    let changed = cfg;
    const items = buildOpenShiftProviderItems(cfg, next => {
      changed = next;
    });
    const server = items.find(item => item.kind === "editable" && item.label === "Server");
    const namespace = items.find(item => item.kind === "editable" && item.label === "New namespace");
    expect(server?.kind).toBe("editable");
    expect(namespace?.kind).toBe("editable");
    if (server?.kind === "editable") {
      expect(server.isDraftValid?.("https://api.example.com")).toBe(true);
      expect(server.isDraftValid?.("http://api.example.com")).toBe(false);
    }
    if (namespace?.kind === "editable") {
      expect(namespace.isDraftValid?.("team-one")).toBe(true);
      expect(namespace.isDraftValid?.("Bad_Name")).toBe(false);
      namespace.set("Bad_Name");
      expect(changed.namespaces).toEqual([]);
      namespace.set("team-one");
      expect(changed.namespaces).toEqual(["team-one"]);
    }
  });

  it("Console takes an HTTPS console URL or nothing, after Server", () => {
    const cfg: OpenShiftMenuConfig = {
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
    let changed = cfg;
    const items = buildOpenShiftProviderItems(cfg, next => {
      changed = next;
    });
    const labels = items.map(item => ("label" in item ? item.label : ""));
    expect(labels.indexOf("Console")).toBe(labels.indexOf("Server") + 1);
    const console = items.find(item => item.kind === "editable" && item.label === "Console");
    if (console?.kind !== "editable") throw new Error("Expected the Console field");
    // Empty is fine: no mark, as nothing is there to check.
    expect(console.valid?.()).toBeNull();
    expect(console.isDraftValid?.("")).toBe(true);
    expect(console.isDraftValid?.("https://console-openshift-console.apps.example.com")).toBe(true);
    expect(console.isDraftValid?.("http://console.example.com")).toBe(false);
    console.set(" https://console.example.com ");
    expect(changed.consoleUrl).toBe("https://console.example.com");
    console.set("");
    expect(changed.consoleUrl).toBe("");
  });

  it("cycles Auto refresh through off/2m/5m/10m", () => {
    const cfg: OpenShiftMenuConfig = {
      enabled: true,
      serverUrl: "https://api.example.com:6443",
      consoleUrl: "",
      tokenEnvVar: "OPENSHIFT_TOKEN",
      namespaces: ["ns"],
      commitShaAnnotation: "dev/commit-sha",
      cacheLimit: 200,
      fetchDepth: 20,
      autoRefreshSeconds: 120,
    };
    let changed = cfg;
    const items = buildOpenShiftProviderItems(cfg, next => {
      changed = next;
    });
    const cycle = items.find(item => item.kind === "cycle" && item.label === "Auto refresh");
    expect(cycle?.kind).toBe("cycle");
    if (cycle?.kind !== "cycle") return;
    expect(cycle.options).toEqual(["off", "2m", "5m", "10m"]);
    expect(cycle.get()).toBe("2m");
    cycle.set("off");
    expect(changed.autoRefreshSeconds).toBe(0);
    cycle.set("10m");
    expect(changed.autoRefreshSeconds).toBe(600);
  });

  it("offers and persists every cache option without expanding fetch size", () => {
    const cfg: OpenShiftMenuConfig = {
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
    let changed = cfg;
    let persisted = cfg;
    const items = buildOpenShiftProviderItems(
      cfg,
      next => {
        changed = next;
      },
      next => {
        persisted = next;
      },
    );
    const cacheCount = items.find(item => item.kind === "cycle" && item.label === "Cache count");
    const fetchSize = items.find(item => item.kind === "cycle" && item.label === "Fetch size");
    if (cacheCount?.kind !== "cycle" || fetchSize?.kind !== "cycle") throw new Error("expected limit rows");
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

describe("buildJenkinsProviderItems", () => {
  it("adds a job URL for API auto-detection", () => {
    const baseCfg: JenkinsMenuConfig = {
      enabled: true,
      username: "user",
      tokenEnvVar: "JENKINS_TOKEN",
      fetchDepth: 20,
      cacheLimit: 200,
      autoRefreshSeconds: 120,
      jobs: [],
    };
    const capture: { changed: JenkinsMenuConfig | null } = { changed: null };
    const items = buildJenkinsProviderItems(baseCfg, cfg => {
      capture.changed = cfg;
    });
    const input = items.find(item => item.kind === "editable" && item.label === "New job");
    expect(input?.kind).toBe("editable");
    if (input?.kind === "editable") {
      expect(input.isDraftValid?.("http://jenkins.example.com/job/foo")).toBe(false);
      expect(input.isDraftValid?.("https://user:token@jenkins.example.com/job/foo")).toBe(false);
      expect(input.isDraftValid?.("https://jenkins.example.com/job/service")).toBe(true);
      input.set("http://jenkins.example.com/job/foo");
      expect(capture.changed).toBeNull();
      input.set(" https://jenkins.example.com/job/service ");
    }
    expect(capture.changed?.jobs).toEqual([{ url: "https://jenkins.example.com/job/service" }]);
  });

  it("cycles fetch size, cache count, and auto refresh", () => {
    const baseCfg: JenkinsMenuConfig = {
      enabled: true,
      username: "user",
      tokenEnvVar: "JENKINS_TOKEN",
      fetchDepth: 20,
      cacheLimit: 200,
      autoRefreshSeconds: 120,
      jobs: [],
    };
    let changed = baseCfg;
    let persisted = baseCfg;
    const items = buildJenkinsProviderItems(
      baseCfg,
      cfg => {
        changed = cfg;
      },
      cfg => {
        persisted = cfg;
      },
    );
    const fetchSize = items.find(item => item.kind === "cycle" && item.label === "Fetch size");
    const cacheCount = items.find(item => item.kind === "cycle" && item.label === "Cache count");
    const autoRefresh = items.find(item => item.kind === "cycle" && item.label === "Auto refresh");
    expect(fetchSize?.kind).toBe("cycle");
    expect(cacheCount?.kind).toBe("cycle");
    expect(autoRefresh?.kind).toBe("cycle");
    if (fetchSize?.kind !== "cycle" || cacheCount?.kind !== "cycle" || autoRefresh?.kind !== "cycle") return;
    expect(fetchSize.get()).toBe("20");
    expect(fetchSize.options).toEqual(["10", "20", "50"]);
    fetchSize.set("10");
    expect(changed.fetchDepth).toBe(10);
    fetchSize.set("50");
    expect(changed.fetchDepth).toBe(50);
    expect(cacheCount.options).toEqual(["50", "100", "200", "500", "1000"]);
    for (const limit of [50, 100, 200, 500, 1000] as const) {
      cacheCount.set(String(limit));
      expect(changed.cacheLimit).toBe(limit);
      expect(persisted).toEqual(changed);
      expect(changed.fetchDepth).toBe(20);
    }
    expect(autoRefresh.options).toEqual(["off", "2m", "5m", "10m"]);
    autoRefresh.set("off");
    expect(changed.autoRefreshSeconds).toBe(0);
    autoRefresh.set("10m");
    expect(changed.autoRefreshSeconds).toBe(600);
  });
});

describe("buildSnykProviderItems", () => {
  it("offers and persists every bounded cache option", () => {
    const cfg: SnykMenuConfig = {
      enabled: true,
      tokenEnvVar: "SNYK_TOKEN",
      autoScanBranches: [],
      scanLatestTag: false,
      maxCachedScans: 200,
      staleAfterDays: 7,
      rescanStale: true,
    };
    let changed = cfg;
    let persisted = cfg;
    const items = buildSnykProviderItems(
      cfg,
      () => [],
      next => {
        changed = next;
      },
      next => {
        persisted = next;
      },
    );
    const cacheCount = items.find(item => item.kind === "cycle" && item.label === "Cache count");
    if (cacheCount?.kind !== "cycle") throw new Error("expected cache row");
    expect(cacheCount.get()).toBe("200");
    expect(cacheCount.options).toEqual(["50", "100", "200", "500", "1000"]);
    for (const limit of [50, 100, 200, 500, 1000] as const) {
      cacheCount.set(String(limit));
      expect(changed.maxCachedScans).toBe(limit);
      expect(persisted).toEqual(changed);
    }
  });

  it("cycles how old a scan may be before its age shows in yellow, and saves it", () => {
    const cfg: SnykMenuConfig = {
      enabled: true,
      tokenEnvVar: "SNYK_TOKEN",
      autoScanBranches: [],
      scanLatestTag: false,
      maxCachedScans: 200,
      staleAfterDays: 7,
      rescanStale: true,
    };
    let persisted = cfg;
    const items = buildSnykProviderItems(
      cfg,
      () => [],
      undefined,
      next => {
        persisted = next;
      },
    );
    const staleAfter = items.find(item => item.kind === "cycle" && item.label === "Stale after");
    if (staleAfter?.kind !== "cycle") throw new Error("expected the Stale after row");
    expect(staleAfter.get()).toBe("7d");
    expect(staleAfter.options).toEqual(["1d", "3d", "5d", "7d", "10d", "14d"]);
    staleAfter.set("1d");
    expect(persisted.staleAfterDays).toBe(1);
  });

  it("turns the newest tag's scan on and off, on the row above the branches", () => {
    const cfg: SnykMenuConfig = {
      enabled: true,
      tokenEnvVar: "SNYK_TOKEN",
      autoScanBranches: ["main"],
      scanLatestTag: false,
      maxCachedScans: 200,
      staleAfterDays: 7,
      rescanStale: true,
    };
    let persisted = cfg;
    const items = buildSnykProviderItems(
      cfg,
      () => [],
      undefined,
      next => {
        persisted = next;
      },
    );
    const labels = items.flatMap(item => ("label" in item ? [item.label] : []));
    expect(labels.indexOf("Latest tag")).toBe(labels.indexOf("Rescan stale") + 1);
    const latestTag = items.find(item => item.kind === "toggle" && item.label === "Latest tag");
    if (latestTag?.kind !== "toggle") throw new Error("expected the Latest tag row");
    expect(latestTag.get()).toBe(false);
    latestTag.set(true);
    expect(persisted).toEqual({ ...cfg, scanLatestTag: true });
  });
});

describe("repo metadata menu validation", () => {
  it("allows blank or 64-char repo metadata values", () => {
    expect(isOptionalRepoMetadataValid("")).toBe(true);
    expect(isOptionalRepoMetadataValid(" ".repeat(10))).toBe(true);
    expect(isOptionalRepoMetadataValid("x".repeat(64))).toBe(true);
  });

  it("rejects trimmed repo metadata values over 64 chars", () => {
    expect(isOptionalRepoMetadataValid("x".repeat(65))).toBe(false);
    expect(isOptionalRepoMetadataValid(`  ${"x".repeat(65)}  `)).toBe(false);
  });

  it("omits blank repo metadata values", () => {
    expect(optionalRepoMetadataValue("  ")).toBeUndefined();
    expect(optionalRepoMetadataValue("  platform  ")).toBe("platform");
  });
});

describe("provider menu consistency", () => {
  const github: GitHubMenuConfig = {
    enabled: true,
    tokenEnvVar: "GITHUB_TOKEN",
    trustedEnterpriseHost: undefined,
    fetchDepth: 20,
    cacheLimit: 200,
    autoRefreshSeconds: 120,
  };
  const jenkins: JenkinsMenuConfig = {
    enabled: true,
    tokenEnvVar: "JENKINS_TOKEN",
    fetchDepth: 20,
    cacheLimit: 200,
    autoRefreshSeconds: 120,
    jobs: [{ url: "https://jenkins.example.com/job/app/" }],
  };
  const openshift: OpenShiftMenuConfig = {
    enabled: true,
    serverUrl: "https://api.example.com:6443",
    consoleUrl: "",
    tokenEnvVar: "OPENSHIFT_TOKEN",
    namespaces: ["team-a"],
    commitShaAnnotation: "dev/commit-sha",
    cacheLimit: 200,
    fetchDepth: 20,
    autoRefreshSeconds: 120,
  };
  const snyk: SnykMenuConfig = {
    enabled: true,
    tokenEnvVar: "SNYK_TOKEN",
    autoScanBranches: [],
    scanLatestTag: false,
    maxCachedScans: 200,
    staleAfterDays: 7,
    rescanStale: true,
  };
  const editable = (items: ReturnType<typeof buildGitHubProviderItems>, label: string) => {
    const item = items.find(entry => entry.kind === "editable" && entry.label === label);
    if (item?.kind !== "editable") throw new Error(`Missing editable ${label}`);
    return item;
  };

  it("every Token row asks for a variable name, rejects invalid names and falls back to its default", () => {
    const saved: string[] = [];
    const cases = [
      [
        buildGitHubProviderItems(github, "https://github.com/o/r.git", TOKENS_SET, c => saved.push(c.tokenEnvVar)),
        "GITHUB_TOKEN",
      ],
      [buildJenkinsProviderItems(jenkins, c => saved.push(c.tokenEnvVar)), "JENKINS_TOKEN"],
      [buildOpenShiftProviderItems(openshift, c => saved.push(c.tokenEnvVar)), "OPENSHIFT_TOKEN"],
      [
        buildSnykProviderItems(
          snyk,
          () => [],
          c => saved.push(c.tokenEnvVar),
        ),
        "SNYK_TOKEN",
      ],
    ] as const;
    for (const [items, fallback] of cases) {
      const token = editable(items, "Token variable");
      expect(token.placeholder).toBe("Enter variable name…");
      expect(token.isDraftValid?.("MY TOKEN")).toBe(false);
      expect(token.isDraftValid?.("MY_TOKEN")).toBe(true);
      token.set("  ");
      expect(saved.at(-1)).toBe(fallback);
    }
  });

  it("duplicate namespaces and job URLs are invalid drafts, like duplicate Snyk branches", () => {
    const namespace = editable(buildOpenShiftProviderItems(openshift), "New namespace");
    expect(namespace.isDraftValid?.("team-a")).toBe(false);
    expect(namespace.isDraftValid?.("team-b")).toBe(true);
    const job = editable(buildJenkinsProviderItems(jenkins), "New job");
    expect(job.isDraftValid?.("https://jenkins.example.com/job/app")).toBe(false);
    expect(job.isDraftValid?.("https://jenkins.example.com/job/other/")).toBe(true);
  });

  it("Snyk shows when it last scanned, like the other providers' Last refresh", () => {
    const items = buildSnykProviderItems(
      snyk,
      () => [],
      undefined,
      undefined,
      () => "2m ago",
    );
    const lastScan = items.find(item => item.kind === "info" && item.label === "Last scan");
    expect(lastScan?.kind === "info" && lastScan.get()).toBe("2m ago");
  });
});

test("a last fetch reads as the graph says an age: just now under a minute, or in the future, then whole units", () => {
  const now = Date.now();
  expect(relativeAgeLabel(new Date(now + 22_325_948_000))).toBe("just now");
  expect(relativeAgeLabel(new Date(now - 5_000))).toBe("just now");
  expect(relativeAgeLabel(new Date(now - 90_000))).toBe("1m ago");
  expect(relativeAgeLabel(new Date(now - 3 * 3_600_000))).toBe("3h ago");
});

test("every text field in Menu → Providers has the same placeholder style: Enter …, ending in the one ellipsis", () => {
  const openShift = buildOpenShiftProviderItems({
    enabled: true,
    serverUrl: "",
    consoleUrl: "",
    tokenEnvVar: "OPENSHIFT_TOKEN",
    namespaces: [],
    commitShaAnnotation: "dev/commit-sha",
    cacheLimit: 200,
    fetchDepth: 20,
    autoRefreshSeconds: 120,
  });
  const placeholders = openShift.flatMap(item =>
    item.kind === "editable" ? [[item.label, item.placeholder ?? ""] as const] : [],
  );
  expect(Object.fromEntries(placeholders)).toMatchObject({
    Server: "Enter server address…",
    Console: "Enter console address…",
  });
  for (const [, placeholder] of placeholders) if (placeholder) expect(placeholder).toMatch(/^Enter [^.…]+…$/);
});
