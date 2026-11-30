import { expect, test } from "bun:test";
import { testRender } from "@opentui/solid";
import type { JSX } from "solid-js";
import type { GraphBadge } from "../../core/provider-model";
import type { SnykScanResult } from "../../core/snyk/types";
import { HoverTipHost } from "../components/hover-tip";
import { createThemeState, ThemeContext } from "../context/theme";
import { JENKINS_GRAPH_COLUMNS } from "./jenkins/module";
import type { ProviderGraphColumns } from "./module";
import { OPENSHIFT_GRAPH_COLUMNS } from "./openshift/graph-columns";
import { CI_GRAPH_COLUMNS, ciGraphColumns } from "./shared/ci-columns";
import { snykGraphColumns } from "./snyk/graph-columns";

const SHA = "a".repeat(40);
const AT = new Date(2026, 8, 11, 13, 26).toISOString();

const badge = (fields: Partial<GraphBadge>): GraphBadge => ({
  sha: SHA,
  badge: "fail",
  passCount: 0,
  failCount: 0,
  runningCount: 0,
  latestRunAt: AT,
  latestStatus: "fail",
  ...fields,
});

/** A provider's two cells for one commit, under a hover host, with the mouse moving. */
async function cells(columns: ProviderGraphColumns, graphBadge: GraphBadge | undefined) {
  const view = (): JSX.Element => (
    <columns.Cells
      sha={SHA}
      badge={graphBadge}
      uncommitted={false}
      active={false}
      dimmed={false}
      widths={{ first: 40, second: 20 }}
      opens={() => columns.opens?.(SHA, graphBadge) ?? [undefined, undefined]}
    />
  );
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <HoverTipHost>
          <box flexDirection="row">{view()}</box>
        </HoverTipHost>
      </ThemeContext.Provider>
    ),
    { width: 80, height: 12, useMouse: true, enableMouseMovement: true },
  );
  await setup.renderOnce();
  const hover = async (text: string) => {
    const line = setup.captureCharFrame().split("\n")[0] ?? "";
    await setup.mockMouse.moveTo(line.indexOf(text) + 1, 0);
    await setup.renderOnce();
    return setup.captureCharFrame();
  };
  return { setup, hover };
}

test("GitHub's run counts say what they count, and the last run its date and time", async () => {
  const { setup, hover } = await cells(
    CI_GRAPH_COLUMNS,
    badge({ failCount: 2, runningCount: 1, unknownCount: 3, passCount: 4, latestStatus: "pass" }),
  );
  try {
    expect(await hover(" 2 ")).toContain(" 2 failed   1 running   3 cancelled or skipped   4 passed ");
    expect(await hover("Sep")).toContain("│ 11. Sep 2026 13:26 │");
  } finally {
    setup.renderer.destroy();
  }
});

test("Jenkins names its grey count as its legend does: aborted or skipped (not built)", async () => {
  const { setup, hover } = await cells(JENKINS_GRAPH_COLUMNS, badge({ failCount: 1, unknownCount: 2 }));
  try {
    expect(await hover(" 1 ")).toContain(" 1 failed   2 aborted or skipped ");
  } finally {
    setup.renderer.destroy();
  }
});

test("OpenShift's resource and event counts say what they count", async () => {
  const { setup, hover } = await cells(
    OPENSHIFT_GRAPH_COLUMNS,
    badge({
      lanes: { live: { failCount: 1, runningCount: 2, unknownCount: 0, passCount: 3 } },
      counts: { cached: 4, failures: 5, warnings: 6, normal: 7, cachedEvents: 8 },
    }),
  );
  try {
    expect(await hover(" 1 ")).toContain(" 1 failing   2 in progress   3 ok   4 only in the cache ");
    expect(await hover(" 5 ")).toContain(" 5 failures   6 warnings   7 normal   8 only in the cache ");
  } finally {
    setup.renderer.destroy();
  }
});

test("Snyk's severity counts name their severity, and the last scan its date and time", async () => {
  const scan = {
    sha: SHA,
    scannedAt: AT,
    counts: { critical: 1, high: 3, medium: 0, low: 0 },
  } as unknown as SnykScanResult;
  const columns = snykGraphColumns({ getCommitData: () => scan, isScanning: () => false });
  const { setup, hover } = await cells(columns, undefined);
  try {
    expect(await hover("C1")).toContain(" 1 critical   3 high   0 medium   0 low ");
    expect(await hover("Sep")).toContain("│ 11. Sep 2026 13:26 │");
  } finally {
    setup.renderer.destroy();
  }
});

test("a count column a click opens shows it under the mouse, 20% lighter; one that opens nothing stays", async () => {
  const counts = badge({ failCount: 2, latestStatus: "fail" });
  const bgUnder = async (columns: ProviderGraphColumns) => {
    const { setup, hover } = await cells(columns, counts);
    try {
      const line = () => setup.captureCharFrame().split("\n")[0] ?? "";
      const bg = () => setup.captureSpans().lines[0]?.spans.find(span => span.text.includes(" 2 "))?.bg;
      const before = bg();
      await hover(" 2 ");
      expect(line()).toContain(" 2 ");
      return { before, after: bg() };
    } finally {
      setup.renderer.destroy();
    }
  };
  const opening = await bgUnder(ciGraphColumns("cancelled", "github-actions"));
  expect(opening.after).not.toEqual(opening.before);
  const plain = await bgUnder(CI_GRAPH_COLUMNS);
  expect(plain.after).toEqual(plain.before);
});
