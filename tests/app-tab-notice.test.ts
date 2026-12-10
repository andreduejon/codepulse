import { describe, expect, test } from "bun:test";
import { UNCOMMITTED_HASH } from "../src/core/git/types";
import { JENKINS_BANNER } from "../src/core/jenkins/banner";
import { OPENSHIFT_BANNER } from "../src/core/openshift/banner";
import type { ProviderView } from "../src/core/provider-model";
import { SNYK_BANNER } from "../src/core/snyk/banner";
import { makeSnykScan } from "../src/testing/fixtures";
import { hasProviderNotice, isTabNoticeStatus, tabNoticeFor } from "../src/tui/app/app-tab-notice";
import type { ProviderStatus } from "../src/tui/context/state";
import { snykTabNotice } from "../src/tui/providers/snyk/module";
import { BUILT_IN_PROVIDERS } from "./test-helpers";

const scan = makeSnykScan({
  sha: "a".repeat(40),
  scannedAt: "2026-10-26T10:00:00.000Z",
  findings: [],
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
  partial: true,
  failedProjects: 1,
  failedTargets: ["web/package.json"],
});
const idle: ProviderStatus = { kind: "idle" };
const notice = (
  view: ProviderView,
  source: string,
  status: ProviderStatus,
  tab: string,
  snykScan: typeof scan | null = null,
) => tabNoticeFor({ view, source, status, providerNotice: view === "snyk" ? snykTabNotice(snykScan, tab) : null });

describe("tab notices", () => {
  test("classifies warning status, strips provider prefix, surfaces Snyk gaps per tab, and scopes commits", () => {
    expect(isTabNoticeStatus({ kind: "warning", message: JENKINS_BANNER.branchLimit(25, 30) })).toBe(true);
    expect(isTabNoticeStatus({ kind: "error", message: JENKINS_BANNER.authFailed })).toBe(false);
    expect(isTabNoticeStatus({ kind: "unavailable", message: JENKINS_BANNER.noJobs })).toBe(false);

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
    expect(
      notice("snyk", "Snyk", { kind: "warning", message: SNYK_BANNER.partialRescan }, "snyk-deps", scan),
    ).toMatchObject({
      title: "Partial scan",
      detail: ["Kept last complete snapshot."],
    });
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
    expect(notice("git", "Git", { kind: "warning", message: "x" }, "files")).toBeNull();

    expect(hasProviderNotice("a".repeat(40), "github-actions", BUILT_IN_PROVIDERS)).toBe(true);
    expect(hasProviderNotice(UNCOMMITTED_HASH, "snyk", BUILT_IN_PROVIDERS)).toBe(true);
    expect(hasProviderNotice(UNCOMMITTED_HASH, "github-actions", BUILT_IN_PROVIDERS)).toBe(false);
    expect(hasProviderNotice("", "snyk", BUILT_IN_PROVIDERS)).toBe(false);
  });
});
