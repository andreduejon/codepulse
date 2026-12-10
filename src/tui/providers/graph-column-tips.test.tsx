import { expect, test } from "bun:test";
import { createSignal } from "solid-js";
import type { GraphBadge } from "../../core/provider-model";
import type { SnykScanResult } from "../../core/snyk/types";
import type { SonarCommitData } from "../../core/sonar/types";
import { testRender } from "../../testing/render";
import { screenHelpers, withSetup } from "../../testing/ui-harness";
import { waitForFrame } from "../../testing/wait";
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

async function cells(columns: ProviderGraphColumns, graphBadge: GraphBadge | undefined, firstWidth = 40) {
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={createThemeState()}>
        <HoverTipHost>
          <box flexDirection="row">
            <columns.Cells
              sha={SHA}
              badge={graphBadge}
              uncommitted={false}
              active={false}
              dimmed={false}
              widths={{ first: firstWidth, second: 20 }}
              opens={() => columns.opens?.(SHA, graphBadge) ?? [undefined, undefined]}
            />
          </box>
        </HoverTipHost>
      </ThemeContext.Provider>
    ),
    { width: 80, height: 12, useMouse: true, enableMouseMovement: true },
  );
  const s = screenHelpers(setup);
  await setup.renderOnce();
  const hover = async (text: string) => {
    const line = s.rows()[0] ?? "";
    await setup.mockMouse.moveTo(line.indexOf(text) + 1, 0);
    await setup.renderOnce();
    return s.frame();
  };
  return { ...setup, ...s, hover };
}

test("GitHub, Jenkins, OpenShift, Snyk, and overflow +N column counts show exact hover tooltips", async () => {
  await withSetup(
    await cells(
      CI_GRAPH_COLUMNS,
      badge({ failCount: 2, runningCount: 1, unknownCount: 3, passCount: 4, latestStatus: "pass" }),
    ),
    async t => {
      const failed = await t.hover(" ✗2 ");
      expect(failed).toContain(" 2 failed ");
      expect(failed).not.toContain("1 running");
      expect(await t.hover(" ✓4 ")).toContain(" 4 passed ");
      expect(await t.hover("Sep")).toContain("│ 11. Sep 2026 13:26 │");
    },
  );

  await withSetup(await cells(JENKINS_GRAPH_COLUMNS, badge({ failCount: 1, unknownCount: 2 })), async t => {
    expect(await t.hover(" ○2 ")).toContain(" 2 aborted or skipped ");
  });

  await withSetup(
    await cells(
      OPENSHIFT_GRAPH_COLUMNS,
      badge({
        lanes: { live: { failCount: 1, runningCount: 2, unknownCount: 0, passCount: 3 } },
        counts: { cached: 4, failures: 5, warnings: 6, normal: 7, cachedEvents: 8 },
      }),
    ),
    async t => {
      expect(await t.hover(" ✗1 ")).toContain(" 1 failed ");
      expect(await t.hover(" 4 ")).toContain(" 4 only in the cache ");
      const failures = await t.hover(" 5 ");
      expect(failures).toContain(" 5 failures ");
      expect(failures).not.toContain("6 warnings");
    },
  );

  const scan = {
    sha: SHA,
    scannedAt: AT,
    counts: { critical: 1, high: 3, medium: 0, low: 0 },
  } as unknown as SnykScanResult;
  await withSetup(
    await cells(snykGraphColumns({ getCommitData: () => scan, isScanning: () => false }), undefined),
    async t => {
      const critical = await t.hover("C1");
      expect(critical).toContain(" 1 critical ");
      expect(critical).not.toContain("3 high");
      expect(await t.hover("H3")).toContain(" 3 high ");
      expect(await t.hover("Sep")).toContain("│ 11. Sep 2026 13:26 │");
    },
  );

  await withSetup(
    await cells(CI_GRAPH_COLUMNS, badge({ failCount: 2, runningCount: 1, unknownCount: 3, passCount: 4 }), 11),
    async t => {
      const hidden = await t.hover(" +3 ");
      expect(hidden).toContain(" 1 running   3 cancelled or skipped   4 passed ");
      expect(hidden).not.toContain("2 failed");
    },
  );
});

test("hovering a clickable count lightens only that count; non-clickable counts stay unchanged", async () => {
  const counts = badge({ failCount: 2, passCount: 4, latestStatus: "fail" });
  const bgUnder = async (columns: ProviderGraphColumns) => {
    let res!: { before: unknown; after: unknown; siblingBefore: unknown; siblingAfter: unknown };
    await withSetup(await cells(columns, counts), async t => {
      const bg = (label: string) => t.captureSpans().lines[0]?.spans.find(s => s.text.includes(label))?.bg;
      const before = bg(" ✗2 ");
      const siblingBefore = bg(" ✓4 ");
      await t.hover(" ✗2 ");
      expect(t.rows()[0]).toContain(" ✗2 ");
      res = { before, after: bg(" ✗2 "), siblingBefore, siblingAfter: bg(" ✓4 ") };
    });
    return res;
  };
  const opening = await bgUnder(ciGraphColumns("cancelled", "github-actions"));
  expect(opening.after).not.toEqual(opening.before);
  expect(opening.siblingAfter).toEqual(opening.siblingBefore);
  const plain = await bgUnder(CI_GRAPH_COLUMNS);
  expect(plain.after).toEqual(plain.before);
});

test("Sonar badges show gate/rating/change tooltips and follow queued → running updates under a resting mouse", async () => {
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
  await withSetup(await cells(sonarGraphColumns({ getCommitData: () => data }), undefined), async t => {
    expect(t.rows()[0]).toContain(" ✗   Sec0   Rel16   Mnt1   Hot3 ");
    const gate = await t.hover(" ✗ ");
    expect(gate).toContain(" Gate ");
    expect(gate).toContain("failed · 2 of 3 conditions");
    expect(gate).not.toContain("Coverage on new code");
    const rel = await t.hover(" Rel16 ");
    expect(rel).toContain(" Reliability ");
    expect(rel).toContain("rated C · 16 open issues · 2 more than before");
    expect(rel).not.toContain("Security");
    expect(await t.hover(" Mnt1 ")).toContain("rated A · 1 open issue");
    expect(await t.hover(" Hot3 ")).toContain("rated E · 3 to review · 1 fewer than before");
  });

  const scan = {
    id: "task-1",
    project: "42_shop:web",
    projectName: "shop",
    branch: "main",
    submittedAt: AT,
    startedAt: null as string | null,
    sha: SHA,
  };
  const [live, setLive] = createSignal<SonarCommitData>({ sha: SHA, analyses: [], queued: [scan] });
  await withSetup(await cells(sonarGraphColumns({ getCommitData: live }), undefined), async t => {
    expect(await t.hover("queued")).toContain("Queued since");
    setLive({ sha: SHA, analyses: [], queued: [{ ...scan, startedAt: new Date(2026, 8, 11, 14, 0).toISOString() }] });
    expect(await waitForFrame(t, "Running since")).not.toContain("Queued since");
  });
});
