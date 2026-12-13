import { expect, test } from "bun:test";
import type { GraphBadge } from "../../core/provider-model";
import type { SnykScanSummary } from "../../core/snyk/types";
import type { SonarCommitData } from "../../core/sonar/types";
import { createThemeState } from "../context/theme";
import type { OverviewPart, ProviderGraphColumns } from "./module";
import { nodeClickHint, nodeOverview } from "./node-overview";
import { openShiftOverview } from "./openshift/graph-columns";
import { CI_GRAPH_COLUMNS, ciOverview } from "./shared/ci-columns";
import { snykOverview } from "./snyk/graph-columns";
import { sonarOverview } from "./sonar/graph-columns";

const SHA = "a".repeat(40);
const theme = createThemeState().theme();
const TWO_HOURS_AGO = new Date(Date.now() - 2 * 3_600_000).toISOString();

/** A line as it reads: marks in brackets, words as they are. */
const read = (parts: readonly OverviewPart[]) =>
  parts.map(part => ("text" in part ? part.text : `[${part.name}]`)).join(" ");

const badge = (fields: Partial<GraphBadge>): GraphBadge => ({
  sha: SHA,
  badge: "fail",
  passCount: 0,
  failCount: 0,
  runningCount: 0,
  latestRunAt: TWO_HOURS_AGO,
  latestStatus: "fail",
  ...fields,
});

test("a node's tooltip has a line per provider in the order given, the names padded so the marks line up", () => {
  const words = (text: string): ProviderGraphColumns => ({ ...CI_GRAPH_COLUMNS, overview: () => [{ text }] });
  const lines = nodeOverview(
    [
      { name: "GitHub", columns: CI_GRAPH_COLUMNS, badges: new Map([[SHA, badge({ failCount: 1 })]]) },
      { name: "OpenShift", columns: words("nothing in the cluster"), badges: new Map() },
    ],
    SHA,
    theme,
  );
  expect(lines.map(line => read(line.line))).toEqual([
    "GitHub    [✗ 1 failed] 2h ago",
    // Words alone start a column later: a mark has a space inside its colour before its name.
    "OpenShift  nothing in the cluster",
  ]);
});

test("a provider keyed by lower-case hashes is found for the graph's hash", () => {
  const lines = nodeOverview(
    [{ name: "Jenkins", columns: CI_GRAPH_COLUMNS, badges: new Map([[SHA, badge({ passCount: 2 })]]) }],
    SHA.toUpperCase(),
    theme,
  );
  expect(read(lines[0]?.line ?? [])).toBe("Jenkins [✓ 2 passed] 2h ago");
});

test("the click's hint says what it does: ancestry through the commit, or off on the commit it runs through", () => {
  expect(nodeClickHint(false)).toBe("click for this commit's ancestry");
  expect(nodeClickHint(true)).toBe("click to end ancestry mode");
});

test("CI: each count with its mark in words and the last run, nothing about time while a run is busy", () => {
  const words = { fail: "failed", running: "running", neutral: "cancelled or skipped", pass: "passed" };
  expect(read(ciOverview(undefined, theme, words))).toBe("no runs");
  expect(read(ciOverview(badge({}), theme, words))).toBe("no runs");
  expect(read(ciOverview(badge({ failCount: 2, passCount: 3 }), theme, words))).toBe(
    "[✗ 2 failed] [✓ 3 passed] 2h ago",
  );
  expect(read(ciOverview(badge({ runningCount: 1, latestStatus: "running" }), theme, words))).toBe("[● 1 running]");
});

test("Snyk: what the scan found by severity, or none in the pass colour, then when, and stale or partial", () => {
  const scan = (counts: SnykScanSummary["counts"], partial = false) =>
    ({ scannedAt: TWO_HOURS_AGO, counts, partial }) as unknown as SnykScanSummary;
  expect(read(snykOverview(null, false, theme, false))).toBe("not scanned");
  expect(read(snykOverview(null, true, theme, false))).toBe("scanning…");
  expect(read(snykOverview(scan({ critical: 1, high: 0, medium: 4, low: 0 }), false, theme, true))).toBe(
    "[1 critical] [4 medium] 2h ago · stale",
  );
  const clean = snykOverview(scan({ critical: 0, high: 0, medium: 0, low: 0 }, true), false, theme, false);
  expect(read(clean)).toBe("[no vulnerabilities] 2h ago · partial");
  expect(clean[0]).toMatchObject({ color: theme.success });
});

test("Sonar: the gate, the qualities rated worse than A by name, then when, or that its scan waits", () => {
  const analysis = {
    key: "an-1",
    gate: "failed",
    date: TWO_HOURS_AGO,
    conditions: [],
    measures: {
      ratings: { security: "A", reliability: "C", maintainability: "A", hotspots: "E" },
      issues: { security: 0, reliability: 16, maintainability: 1, hotspots: 3 },
    },
  };
  const data = (fields: Partial<SonarCommitData>) =>
    ({ sha: SHA, analyses: [], queued: [], ...fields }) as unknown as SonarCommitData;
  expect(read(sonarOverview(null, theme))).toBe("not analysed");
  expect(read(sonarOverview(data({ queued: [{ startedAt: null }] as never }), theme))).toBe("queued");
  expect(read(sonarOverview(data({ analyses: [analysis] as never }), theme))).toBe(
    "[✗ gate failed] [Reliability C] [Security hotspots E] 2h ago",
  );
  expect(
    read(
      sonarOverview(data({ analyses: [analysis] as never, queued: [{ startedAt: TWO_HOURS_AGO }] as never }), theme),
    ),
  ).toBe("[✗ gate failed] [Reliability C] [Security hotspots E] running");
});

test("OpenShift: its resources, the failures and warnings among its events, and where it runs now", () => {
  expect(read(openShiftOverview(undefined, theme))).toBe("nothing in the cluster");
  const running = badge({
    lanes: { live: { passCount: 1, failCount: 0, runningCount: 1, unknownCount: 0 } },
    counts: { warnings: 2, normal: 5 },
    namespaces: [
      { namespace: "production", state: "live" },
      { namespace: "staging", state: "rolling" },
    ],
  });
  expect(read(openShiftOverview(running, theme))).toBe(
    "[● 1 running] [✓ 1 passed] [2 warnings] runs in production, staging",
  );
});
