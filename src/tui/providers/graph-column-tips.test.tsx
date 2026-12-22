import { expect, test } from "bun:test";
import { createSignal, type JSX } from "solid-js";
import type { GraphBadge } from "../../core/provider-model";
import type { SnykScanResult } from "../../core/snyk/types";
import type { SonarCommitData } from "../../core/sonar/types";
import { testRender } from "../../testing/render";
import { eventually, waitForFrame } from "../../testing/wait";
import { HoverTipHost } from "../components/hover-tip";
import { createThemeState, ThemeContext } from "../context/theme";
import { JENKINS_GRAPH_COLUMNS } from "./jenkins/module";
import type { ProviderGraphColumns } from "./module";
import { OPENSHIFT_GRAPH_COLUMNS } from "./openshift/graph-columns";
import { CI_GRAPH_COLUMNS, ciGraphColumns } from "./shared/ci-columns";
import { snykGraphColumns } from "./snyk/graph-columns";
import { sonarGraphColumns } from "./sonar/graph-columns";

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
async function cells(columns: ProviderGraphColumns, graphBadge: GraphBadge | undefined, firstWidth = 40) {
  const view = (): JSX.Element => (
    <columns.Cells
      sha={SHA}
      badge={graphBadge}
      uncommitted={false}
      active={false}
      dimmed={false}
      widths={{ first: firstWidth, second: 20 }}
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
  const hover = async (text: string, shows?: string) => {
    const line = setup.captureCharFrame().split("\n")[0] ?? "";
    await setup.mockMouse.moveTo(line.indexOf(text) + 1, 0);
    // Its tooltip: on a slow runner a frame later.
    if (shows) return waitForFrame(setup, shows);
    await setup.renderOnce();
    return setup.captureCharFrame();
  };
  return { setup, hover };
}

test("each of GitHub's run counts says what it counts, alone; the last run its date and time", async () => {
  const { setup, hover } = await cells(
    CI_GRAPH_COLUMNS,
    badge({ failCount: 2, runningCount: 1, unknownCount: 3, passCount: 4, latestStatus: "pass" }),
  );
  try {
    const failed = await hover(" ✗2 ", " 2 failed ");
    expect(failed).not.toContain("1 running");
    await hover(" ✓4 ", " 4 passed ");
    await hover("Sep", "│ 11. Sep 2026 13:26 │");
  } finally {
    await setup.dispose();
  }
});

test("Jenkins names its grey count as its legend does: aborted or skipped (not built)", async () => {
  const { setup, hover } = await cells(JENKINS_GRAPH_COLUMNS, badge({ failCount: 1, unknownCount: 2 }));
  try {
    await hover(" ○2 ", " 2 aborted or skipped ");
  } finally {
    await setup.dispose();
  }
});

test("each of OpenShift's resource and event counts says what it counts", async () => {
  const { setup, hover } = await cells(
    OPENSHIFT_GRAPH_COLUMNS,
    badge({
      lanes: { live: { failCount: 1, runningCount: 2, unknownCount: 0, passCount: 3 } },
      counts: { cached: 4, failures: 5, warnings: 6, normal: 7, cachedEvents: 8 },
    }),
  );
  try {
    await hover(" ✗1 ", " 1 failed ");
    await hover(" 4 ", " 4 only in the cache ");
    const failures = await hover(" 5 ", " 5 failures ");
    expect(failures).not.toContain("6 warnings");
  } finally {
    await setup.dispose();
  }
});

test("each of Snyk's severity counts names its severity, and the last scan its date and time", async () => {
  const scan = {
    sha: SHA,
    scannedAt: AT,
    counts: { critical: 1, high: 3, medium: 0, low: 0 },
  } as unknown as SnykScanResult;
  const columns = snykGraphColumns({ getSummary: () => scan, isScanning: () => false, toolMissing: () => false });
  const { setup, hover } = await cells(columns, undefined);
  try {
    const critical = await hover("C1", " 1 critical ");
    expect(critical).not.toContain("3 high");
    await hover("H3", " 3 high ");
    await hover("Sep", "│ 11. Sep 2026 13:26 │");
  } finally {
    await setup.dispose();
  }
});

test("a count column a click opens shows it under the mouse, 20% lighter; one that opens nothing stays", async () => {
  const counts = badge({ failCount: 2, latestStatus: "fail" });
  const bgUnder = async (columns: ProviderGraphColumns, lit: boolean) => {
    const { setup, hover } = await cells(columns, counts);
    try {
      const line = () => setup.captureCharFrame().split("\n")[0] ?? "";
      const bg = () => setup.captureSpans().lines[0]?.spans.find(span => span.text.includes(" ✗2 "))?.bg;
      const before = bg();
      await hover(" ✗2 ");
      expect(line()).toContain(" ✗2 ");
      // The hover shows: on a slow runner a frame later.
      if (lit)
        await eventually(async () => {
          await setup.renderOnce();
          expect(bg()).not.toEqual(before);
        });
      return { before, after: bg() };
    } finally {
      await setup.dispose();
    }
  };
  const opening = await bgUnder(ciGraphColumns("cancelled", "github-actions"), true);
  expect(opening.after).not.toEqual(opening.before);
  const plain = await bgUnder(CI_GRAPH_COLUMNS, false);
  expect(plain.after).toEqual(plain.before);
});

test("each of Sonar's badges names itself, and below it says its rating, count and change, or how the gate ended", async () => {
  const data = {
    sha: SHA,
    queued: [],
    analyses: [
      {
        key: "an-1",
        gate: "failed",
        date: AT,
        conditions: [
          { metric: "new_coverage", passed: false, comparator: "LT", threshold: "80", actual: "72.5" },
          { metric: "new_duplicated_lines_density", passed: true, comparator: "GT", threshold: "3", actual: "1.2" },
          { metric: "new_violations", passed: false, comparator: "GT", threshold: "0", actual: "3" },
        ],
        measures: {
          ratings: { security: "A", reliability: "C", maintainability: "A", hotspots: "E" },
          issues: { security: 0, reliability: 16, maintainability: 1, hotspots: 3 },
        },
        previous: { ratings: {}, issues: { reliability: 14, maintainability: 1, hotspots: 4 } },
      },
    ],
  } as unknown as SonarCommitData;
  const { setup, hover } = await cells(sonarGraphColumns({ getCommitData: () => data }), undefined);
  try {
    const line = setup.captureCharFrame().split("\n")[0] ?? "";
    expect(line).toContain(" ✗   S0   R16   M1   H3 ");
    const gate = await hover(" ✗ ", "failed · 2 of 3 conditions");
    expect(gate).toContain(" Gate ");
    // Which ones is in the Quality gate tab.
    expect(gate).not.toContain("Coverage on new code");
    const reliability = await hover(" R16 ", "rated C · 16 open issues · 2 more than before");
    expect(reliability).toContain(" Reliability ");
    expect(reliability).not.toContain("Security");
    await hover(" M1 ", "rated A · 1 open issue");
    await hover(" H3 ", "rated E · 3 to review · 1 fewer than before");
  } finally {
    await setup.dispose();
  }
});

test("the +N of counts that didn't fit shows them, as the branch badges' does", async () => {
  const { setup, hover } = await cells(
    CI_GRAPH_COLUMNS,
    badge({ failCount: 2, runningCount: 1, unknownCount: 3, passCount: 4 }),
    // Room for one count and the +N: the other three are in it.
    11,
  );
  try {
    const hidden = await hover(" +3 ", " 1 running   3 cancelled or skipped   4 passed ");
    expect(hidden).not.toContain("2 failed");
  } finally {
    await setup.dispose();
  }
});

test("only the count under the mouse shows a click opens it, lighter: the others in its column stay", async () => {
  const { setup, hover } = await cells(
    ciGraphColumns("cancelled", "github-actions"),
    badge({ failCount: 2, passCount: 4, latestStatus: "fail" }),
  );
  try {
    const bgOf = (text: string) => setup.captureSpans().lines[0]?.spans.find(span => span.text.includes(text))?.bg;
    const [failed, passed] = [bgOf(" ✗2 "), bgOf(" ✓4 ")];
    await hover(" ✗2 ");
    await eventually(async () => {
      await setup.renderOnce();
      expect(bgOf(" ✗2 ")).not.toEqual(failed);
    });
    expect(bgOf(" ✓4 ")).toEqual(passed);
  } finally {
    await setup.dispose();
  }
});

test("Sonar's Last analysis tooltip, open under a resting mouse, follows its scan: queued, then running once Sonar starts", async () => {
  const scan = {
    id: "task-1",
    project: "42_shop:web",
    projectName: "shop",
    branch: "main",
    submittedAt: AT,
    startedAt: null as string | null,
    sha: SHA,
  };
  const [data, setData] = createSignal<SonarCommitData>({ sha: SHA, analyses: [], queued: [scan] });
  const { setup, hover } = await cells(sonarGraphColumns({ getCommitData: () => data() }), undefined);
  try {
    await hover("queued", "Queued since");
    // A refresh: Sonar has started on it. The mouse hasn't moved.
    setData({ sha: SHA, analyses: [], queued: [{ ...scan, startedAt: new Date(2026, 8, 11, 14, 0).toISOString() }] });
    const frame = await waitForFrame(setup, "Running since");
    expect(frame).not.toContain("Queued since");
  } finally {
    await setup.dispose();
  }
});
