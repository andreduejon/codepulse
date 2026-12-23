import { describe, expect, test } from "bun:test";
import { helpRows, KEYBINDS } from "../src/tui/keybinds";
import { buildGitHubProviderItems } from "../src/tui/providers/github-actions/menu-items";
import { buildJenkinsProviderItems } from "../src/tui/providers/jenkins/menu-items";
import { buildOpenShiftProviderItems } from "../src/tui/providers/openshift/menu-items";
import { buildSnykProviderItems } from "../src/tui/providers/snyk/menu-items";
import { BUILT_IN_MODULES } from "./test-helpers";

/** The app's tokens with this provider's set up. */
const TOKENS_SET = { isSet: () => true, failure: () => null };

/** Help → Providers: each provider's section from its module. */
const PROVIDER_HELP = helpRows("providers", BUILT_IN_MODULES);

function sectionKeys(label: string): string[] {
  const rows = KEYBINDS.general;
  const start = rows.findIndex(row => row.kind === "section" && row.label === label);
  if (start < 0) throw new Error(`Missing help section ${label}`);
  const end = rows.findIndex((row, index) => index > start && row.kind === "section");
  return rows.slice(start + 1, end < 0 ? undefined : end).flatMap(row => (row.kind === "binding" ? [row.key] : []));
}

describe("help reference", () => {
  test("the Logs section lists every key the CI and OpenShift log footers advertise", () => {
    const keys = sectionKeys("Logs");
    for (const key of [
      "/",
      "n/N",
      "c",
      "w",
      "r",
      "o",
      "esc",
      "g/G",
      "space",
      "shift ↑/↓",
      "↑/↓  or  j/k",
      "←/→  or  h/l",
    ]) {
      expect(keys).toContain(key);
    }
  });

  test("each provider's section ends in a spacer, so the next one stands apart", () => {
    for (const module of BUILT_IN_MODULES) {
      if (module.help?.length) expect(module.help.at(-1)).toEqual({ kind: "spacer" });
    }
  });

  test("help text stays short: no semicolons or long dashes", () => {
    const texts = [KEYBINDS.general, KEYBINDS.commands, PROVIDER_HELP]
      .flat()
      .flatMap(row => (row.kind === "binding" ? [row.desc] : row.kind === "section" ? [row.label] : []));
    for (const text of texts) expect(text).not.toMatch(/[;—–]/);
  });

  test("shift keys are written one way everywhere (`shift ↑/↓`)", () => {
    const all = [...KEYBINDS.general, ...KEYBINDS.commands].flatMap(row => (row.kind === "binding" ? [row.key] : []));
    expect(all.some(key => key.includes("shift +") || key.includes("shift+"))).toBe(false);
  });

  test("provider help uses the menu's section and row names", () => {
    const headers = PROVIDER_HELP.flatMap(row => (row.kind === "section" ? [row.label] : []));
    const menus = [
      buildGitHubProviderItems(
        {
          enabled: true,
          tokenEnvVar: "GITHUB_TOKEN",
          trustedEnterpriseHost: undefined,
          fetchDepth: 20,
          cacheLimit: 200,
          autoRefreshSeconds: 120,
        },
        "https://github.com/o/r.git",
        TOKENS_SET,
      ),
      buildJenkinsProviderItems({
        enabled: true,
        tokenEnvVar: "JENKINS_TOKEN",
        fetchDepth: 20,
        cacheLimit: 200,
        autoRefreshSeconds: 120,
        jobs: [],
      }),
      buildOpenShiftProviderItems({
        enabled: true,
        serverUrl: "",
        consoleUrl: "",
        tokenEnvVar: "OPENSHIFT_TOKEN",
        namespaces: [],
        commitShaAnnotation: "dev/commit-sha",
        cacheLimit: 200,
        fetchDepth: 20,
        autoRefreshSeconds: 120,
      }),
      buildSnykProviderItems(
        {
          enabled: true,
          tokenEnvVar: "SNYK_TOKEN",
          autoScanBranches: [],
          scanLatestTag: false,
          maxCachedScans: 200,
          staleAfterDays: 7,
          rescanStale: true,
        },
        () => [],
      ),
    ];
    for (const items of menus) {
      const header = items.find(item => item.kind === "header")?.label ?? "";
      expect(headers).toContain(header);
      const start = PROVIDER_HELP.findIndex(row => row.kind === "section" && row.label === header);
      const end = PROVIDER_HELP.findIndex((row, index) => index > start && row.kind === "section");
      const helpKeys = PROVIDER_HELP.slice(start + 1, end < 0 ? undefined : end).flatMap(row =>
        row.kind === "binding" ? [row.key] : [],
      );
      for (const item of items) {
        if (item.kind === "header" || item.kind === "copyable" || !("label" in item)) continue;
        expect(helpKeys).toContain(item.label);
      }
    }
  });
});
