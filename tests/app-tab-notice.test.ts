import { describe, expect, test } from "bun:test";
import { UNCOMMITTED_HASH } from "../src/core/git/types";
import { JENKINS_BANNER } from "../src/core/jenkins/banner";
import { OPENSHIFT_BANNER } from "../src/core/openshift/banner";
import type { ProviderView } from "../src/core/provider-model";
import type { SnykScanResult } from "../src/core/snyk/types";
import { hasProviderNotice, isTabNoticeStatus, tabNoticeFor } from "../src/tui/app/app-tab-notice";
import type { ProviderStatus } from "../src/tui/context/state";
import { snykTabNotice } from "../src/tui/providers/snyk/module";
import { BUILT_IN_PROVIDERS } from "./test-helpers";

const scan: SnykScanResult = {
  sha: "a".repeat(40),
  scannedAt: "2026-10-26T10:00:00.000Z",
  includesDev: true,
  dependencyProjects: [
    { targetFile: "package.json", packageManager: "npm", status: "scanned", graphs: [], reason: null },
    {
      targetFile: "web/package.json",
      packageManager: "npm",
      status: "failed",
      graphs: [],
      reason: "Missing node_modules folder.",
    },
  ],
  counts: { critical: 0, high: 0, medium: 0, low: 0 },
  findings: [],
  partial: true,
  failedProjects: 1,
  failedTargets: ["web/package.json"],
};

const idle: ProviderStatus = { kind: "idle" };
const notice = (
  view: string,
  source: string,
  status: ProviderStatus,
  tab: string,
  snykScan = null as typeof scan | null,
  keptComplete = false,
) =>
  tabNoticeFor({
    view: view as ProviderView,
    source,
    status,
    providerNotice: view === "snyk" ? snykTabNotice(snykScan, tab, keptComplete) : null,
  });

describe("tab notices", () => {
  test("only warnings leave the banner for the tab", () => {
    expect(isTabNoticeStatus({ kind: "warning", message: JENKINS_BANNER.branchLimit(25, 30) })).toBe(true);
    expect(isTabNoticeStatus({ kind: "error", message: JENKINS_BANNER.authFailed })).toBe(false);
    expect(isTabNoticeStatus({ kind: "unavailable", message: JENKINS_BANNER.noJobs })).toBe(false);
  });

  test("provider warnings become a headline without the provider name", () => {
    expect(
      notice("openshift", "OpenShift", { kind: "warning", message: OPENSHIFT_BANNER.watchDenied }, "info"),
    ).toEqual({
      key: `status:openshift:${OPENSHIFT_BANNER.watchDenied}`,
      fromStatus: true,
      kind: "warning",
      title: "Watch denied",
      detail: ["Resource data might be stale. Reload to refresh."],
      entries: [],
    });
    expect(
      notice("jenkins", "Jenkins", { kind: "warning", message: JENKINS_BANNER.branchLimit(25, 30) }, "jenkins"),
    ).toMatchObject({
      title: "Branch jobs · 25 of 30 read",
      detail: ["Branches in the graph come first. Builds on the other 5 do not show."],
    });
  });

  test("a partial Snyk rescan that kept the complete scan says so on that commit's Vulnerabilities tab", () => {
    const complete: SnykScanResult = { ...scan, dependencyProjects: [], partial: undefined, failedProjects: undefined };
    expect(notice("snyk", "Snyk", idle, "snyk", complete, true)).toEqual({
      key: `snyk:${scan.sha}:${scan.scannedAt}`,
      fromStatus: false,
      kind: "warning",
      title: "Partial rescan",
      detail: ["Kept the last complete scan for this commit."],
      entries: [],
    });
    expect(notice("snyk", "Snyk", idle, "snyk", complete)).toBeNull();
    expect(notice("snyk", "Snyk", idle, "snyk-deps", complete, true)).toBeNull();
  });

  test("Snyk scans show their coverage gaps per tab, keyed by scan", () => {
    expect(notice("snyk", "Snyk", idle, "snyk-deps", scan)).toMatchObject({
      key: `snyk-deps:${scan.sha}:${scan.scannedAt}`,
      fromStatus: false,
      title: "1 project failed",
      entries: [{ label: "web/package.json", text: "Missing node_modules folder." }],
    });
    expect(notice("snyk", "Snyk", idle, "snyk", scan)).toMatchObject({
      key: `snyk:${scan.sha}:${scan.scannedAt}`,
      title: "Partial scan · 1 project failed",
    });
    expect(notice("snyk", "Snyk", idle, "info", scan)).toBeNull();
    expect(notice("snyk", "Snyk", idle, "snyk", null)).toBeNull();
  });

  test("the Git view has no tab notices", () => {
    expect(notice("git", "Git", { kind: "warning", message: "x" }, "files")).toBeNull();
  });
});

describe("which commits have a provider's tab notice", () => {
  test("a commit's, and the uncommitted node's where its provider scans the working tree (Snyk's partial scan)", () => {
    const commit = "a".repeat(40);
    expect(hasProviderNotice(commit, "github-actions", BUILT_IN_PROVIDERS)).toBe(true);
    expect(hasProviderNotice(UNCOMMITTED_HASH, "snyk", BUILT_IN_PROVIDERS)).toBe(true);
    expect(hasProviderNotice(UNCOMMITTED_HASH, "github-actions", BUILT_IN_PROVIDERS)).toBe(false);
    expect(hasProviderNotice("", "snyk", BUILT_IN_PROVIDERS)).toBe(false);
  });
});
