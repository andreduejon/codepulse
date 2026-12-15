import { expect, test } from "bun:test";
import type { GraphBadge } from "../../core/provider-model";
import type { ProviderStatus } from "../../core/provider-status";
import type { SnykScanSummary } from "../../core/snyk/types";
import type { SonarCommitData } from "../../core/sonar/types";
import { createThemeState } from "../context/theme";
import { statusColor } from "../utils/status-color";
import { noteParts, plainNote } from "../utils/ui-name";
import type { OverviewPart, ProviderGraphColumns } from "./module";
import { nodeClickHint, nodeOverview, overviewStatus } from "./node-overview";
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

test("a node's tooltip is a table without lines: names, badges and words each start in one column", () => {
  const words = (text: string): ProviderGraphColumns => ({ ...CI_GRAPH_COLUMNS, overview: () => [{ text }] });
  const lines = nodeOverview(
    [
      { name: "GitHub", columns: CI_GRAPH_COLUMNS, badges: new Map([[SHA, badge({ failCount: 1 })]]) },
      { name: "Jenkins", columns: CI_GRAPH_COLUMNS, badges: new Map([[SHA, badge({ failCount: 1, passCount: 2 })]]) },
      { name: "OpenShift", columns: words("nothing in the cluster"), badges: new Map() },
    ],
    SHA,
    theme,
  );
  // As drawn: a badge is its name with a space on each side, one column between two parts.
  const drawn = (parts: readonly OverviewPart[]) =>
    parts.map(part => ("text" in part ? part.text : ` ${part.name} `)).join(" ");
  expect(lines.map(line => drawn(line.line))).toEqual([
    "GitHub     ✗1       2h ago",
    "Jenkins    ✗1   ✓2  2h ago",
    // Words alone take the badges' column, from where a badge's colour starts.
    "OpenShift nothing in the cluster",
  ]);
});

test("a provider keyed by lower-case hashes is found for the graph's hash", () => {
  const lines = nodeOverview(
    [{ name: "Jenkins", columns: CI_GRAPH_COLUMNS, badges: new Map([[SHA, badge({ passCount: 2 })]]) }],
    SHA.toUpperCase(),
    theme,
  );
  expect(read(lines[0]?.line ?? [])).toBe("Jenkins [✓2] 2h ago");
});

test("the click's hint names ancestry mode as the command bar does: on, off on its commit, or moved here", () => {
  expect(plainNote(nodeClickHint(null, SHA) ?? "")).toBe("click to enable ancestry mode");
  expect(plainNote(nodeClickHint(SHA, SHA) ?? "")).toBe("click to disable ancestry mode");
  expect(plainNote(nodeClickHint("b".repeat(40), SHA) ?? "")).toBe("click to move ancestry mode here");
  // The mode's name reads as UI: in the accent, underlined, as a tab a click opens.
  expect(noteParts(nodeClickHint(null, SHA) ?? "")).toContainEqual({ text: "ancestry", ui: true });
  // In search or path mode a click only selects the row: nothing to say.
  expect(nodeClickHint(null, SHA, "search")).toBeUndefined();
  expect(nodeClickHint(SHA, SHA, "path")).toBeUndefined();
});

test("a provider with nothing for the commit says it is fetching, failed or unavailable, not that it has none", () => {
  const status = (kind: "loading" | "error" | "unavailable" | "idle") =>
    read(
      nodeOverview(
        [
          {
            name: "Jenkins",
            columns: CI_GRAPH_COLUMNS,
            badges: new Map(),
            status: kind === "loading" || kind === "idle" ? { kind } : { kind, message: "x" },
          },
        ],
        SHA,
        theme,
      )[0]?.line ?? [],
    );
  expect(status("loading")).toBe("Jenkins fetching…");
  expect(status("error")).toBe("Jenkins failed");
  expect(status("unavailable")).toBe("Jenkins unavailable");
  expect(status("idle")).toBe("Jenkins no runs");
  // A commit it has a badge for reads as ever, whatever it is doing for the others.
  const loaded = nodeOverview(
    [
      {
        name: "Jenkins",
        columns: CI_GRAPH_COLUMNS,
        badges: new Map([[SHA, badge({ passCount: 2 })]]),
        status: { kind: "loading" },
      },
    ],
    SHA,
    theme,
  );
  expect(read(loaded[0]?.line ?? [])).toBe("Jenkins [✓2] 2h ago");
});

test("a provider whose own words say its state (Snyk) still says when it can't run at all", () => {
  const own = { ...CI_GRAPH_COLUMNS, overviewStatus: false, overview: () => [{ text: "not scanned" }] };
  const line = (status: ProviderStatus) =>
    read(nodeOverview([{ name: "Snyk", columns: own, badges: new Map(), status }], SHA, theme)[0]?.line ?? []);
  expect(line({ kind: "unavailable", message: "No token" })).toBe("Snyk unavailable");
  // Busy or failed, its words for the commit (`scanning…`, `not scanned`) are the truer ones.
  expect(line({ kind: "loading" })).toBe("Snyk not scanned");
  expect(line({ kind: "error", message: "x" })).toBe("Snyk not scanned");
});

/** A badge's colours as a part has them. */
const colours = (part: OverviewPart | undefined) =>
  part && "name" in part ? { color: part.color, fg: part.fg } : part?.color;

test("CI: the badges its Status column shows, in their colours, then its Last run's words", () => {
  const words = { fail: "failed", running: "running", neutral: "cancelled or skipped", pass: "passed" };
  expect(read(ciOverview(undefined, theme, words))).toBe("no runs");
  const failed = ciOverview(badge({ failCount: 2, passCount: 3 }), theme, words);
  expect(read(failed)).toBe("[✗2] [✓3] 2h ago");
  expect(colours(failed[0])).toEqual({ color: theme.error, fg: theme.background });
  const running = ciOverview(badge({ runningCount: 1, latestStatus: "running" }), theme, words);
  expect(read(running)).toBe("[●1] running");
  expect(colours(running[1])).toBe(statusColor(theme, "running"));
  expect(read(ciOverview(badge({ runningCount: 1, latestStatus: "queued" }), theme, words))).toBe("[●1] queued");
});

test("Snyk: its four severity badges, then when it scanned, stale in the warning colour, and a partial scan's ?", () => {
  const scan = (counts: SnykScanSummary["counts"], partial = false) =>
    ({ scannedAt: TWO_HOURS_AGO, counts, partial }) as unknown as SnykScanSummary;
  expect(read(snykOverview(null, false, theme, false))).toBe("not scanned");
  expect(read(snykOverview(null, true, theme, false))).toBe("scanning…");
  // Its tool missing: a commit without a scan can't get one, said in the warning colour. One with a scan shows it.
  const missing = snykOverview(null, false, theme, false, true);
  expect(read(missing)).toBe("unavailable");
  expect(colours(missing[0])).toBe(theme.warning);
  expect(read(snykOverview(scan({ critical: 0, high: 1, medium: 0, low: 0 }), false, theme, false, true))).toBe(
    "[C0] [H1] [M0] [L0] 2h ago",
  );
  const stale = snykOverview(scan({ critical: 1, high: 0, medium: 4, low: 0 }), false, theme, true);
  expect(read(stale)).toBe("[C1] [H0] [M4] [L0] 2h ago");
  expect(colours(stale[1])).toEqual({ color: theme.backgroundElementActive, fg: theme.foregroundMuted });
  expect(colours(stale[4])).toBe(theme.warning);
  const partial = snykOverview(scan({ critical: 0, high: 0, medium: 0, low: 0 }, true), false, theme, false);
  expect(read(partial)).toBe("[C0] [H0] [M0] [L0] 2h ago ?");
  expect(colours(partial[4])).toBeUndefined();
  expect(colours(partial[5])).toBe(theme.warning);
});

test("Sonar: the gate's badge and each quality's, then when it was analysed, or that its scan waits or runs", () => {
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
  expect(read(sonarOverview(data({ analyses: [analysis] as never }), theme))).toBe("[✗] [S0] [R16] [M1] [H3] 2h ago");
  expect(
    read(
      sonarOverview(data({ analyses: [analysis] as never, queued: [{ startedAt: TWO_HOURS_AGO }] as never }), theme),
    ),
  ).toBe("[✗] [S0] [R16] [M1] [H3] running");
});

test("OpenShift: the badges of its Resources column, then its Events column's", () => {
  expect(read(openShiftOverview(undefined, theme))).toBe("nothing in the cluster");
  const running = badge({
    lanes: { live: { passCount: 1, failCount: 0, runningCount: 1, unknownCount: 0 } },
    counts: { warnings: 2, normal: 5 },
  });
  expect(read(openShiftOverview(running, theme))).toBe("[●1] [✓1] · [2] [5]");
  // Only the namespaces that run it (a commit below the window the resources were listed for): it is in the cluster.
  const deployed = badge({
    namespaces: [
      { namespace: "shop-dev", state: "live" },
      { namespace: "shop-test", state: "rolling" },
    ],
  });
  expect(read(openShiftOverview(deployed, theme))).toBe("runs in shop-dev, shop-test");
});

test("the tooltip knows what the footer knows: unavailable, or fetching in the background, before the tab shows it", () => {
  const idle: ProviderStatus = { kind: "idle" };
  const provider = (available: boolean, activity: string | null = null) => ({
    isAvailable: () => available,
    activity: () => activity,
  });
  expect(overviewStatus(idle, provider(false))).toEqual({ kind: "unavailable", message: "" });
  expect(overviewStatus(idle, provider(true, "fetching"))).toEqual({ kind: "loading" });
  expect(overviewStatus(idle, provider(true))).toEqual(idle);
  expect(overviewStatus(idle, undefined)).toEqual(idle);
  // Its tab's own status, once there, says it.
  expect(overviewStatus({ kind: "error", message: "401" }, provider(false))).toEqual({ kind: "error", message: "401" });
});
