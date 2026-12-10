import { expect, spyOn, test } from "bun:test";
import type { JSX } from "solid-js";
import type { GraphBadge } from "../../../core/provider-model";
import { makeSnykScan } from "../../../testing/fixtures";
import { testRender } from "../../../testing/render";
import { rgba, screenHelpers, withSetup } from "../../../testing/ui-harness";
import { AppStateContext, createAppState } from "../../context/state";
import { createThemeState, ThemeContext } from "../../context/theme";
import { ActionsCountsColumn } from "../shared/ci-columns";
import { SnykScanColumn } from "../snyk/graph-columns";

const theme = createThemeState();
const badge: GraphBadge = {
  sha: "a",
  badge: "fail",
  passCount: 2,
  failCount: 1,
  runningCount: 0,
  unknownCount: 1,
  latestRunAt: "2026-01-01T00:00:00Z",
  latestStatus: "fail",
};
const scan = (partial: boolean, scannedAt = "2026-01-01T00:00:00Z") =>
  makeSnykScan({ sha: "a", scannedAt, findings: [], partial });

async function render(node: () => JSX.Element) {
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={theme}>
        <AppStateContext.Provider value={createAppState(100, 0, 0)}>
          <box flexDirection="row">{node()}</box>
        </AppStateContext.Provider>
      </ThemeContext.Provider>
    ),
    { width: 40, height: 2 },
  );
  const s = screenHelpers(setup);
  await s.flush();
  return { ...setup, ...s };
}

test("CI chips show counts with marks, dim on dimmed rows, and collapse into +N on tight widths", async () => {
  await withSetup(
    await render(() => <ActionsCountsColumn badge={badge} active={false} dimmed={false} width={18} />),
    async t => {
      expect(t.frame()).toContain(" ✗1   ○1   ✓2 ");
      expect(t.spanOf(" ✗1 ")?.bg).toEqual(rgba(theme.theme().error));
    },
  );
  await withSetup(
    await render(() => <ActionsCountsColumn badge={badge} active={false} dimmed width={18} />),
    async t => {
      for (const span of t.captureSpans().lines[0]?.spans.filter(s => /\d/.test(s.text)) ?? [])
        expect(span.fg).toEqual(rgba(theme.theme().foregroundMuted));
    },
  );
  const many: GraphBadge = { ...badge, failCount: 12, runningCount: 12, unknownCount: 12, passCount: 12 };
  await withSetup(
    await render(() => <ActionsCountsColumn badge={many} active={false} dimmed={false} width={18} />),
    async t => {
      expect(t.frame()).toMatch(/ ✗12 {3}●12 {3}\+2 /);
    },
  );
  await withSetup(
    await render(() => <ActionsCountsColumn badge={many} active={false} dimmed={false} width={6} />),
    async t => {
      expect(t.frame()).toContain(" +4 ");
    },
  );
});

test("SnykScanColumn shows partial ?, clean date, scanning… state, and fits same-year absolute date with ?", async () => {
  await withSetup(
    await render(() => <SnykScanColumn scan={scan(true)} scanning={false} active={false} dimmed={false} width={11} />),
    async t => {
      expect(t.spanOf("?")?.fg).toEqual(rgba(theme.theme().warning));
    },
  );
  await withSetup(
    await render(() => <SnykScanColumn scan={scan(false)} scanning={false} active={false} dimmed={false} width={11} />),
    async t => {
      expect(t.frame()).not.toContain("?");
    },
  );
  await withSetup(
    await render(() => <SnykScanColumn scan={null} scanning active={false} dimmed={false} width={11} />),
    async t => {
      expect(t.frame()).toContain("scanning…");
    },
  );
  const clock = spyOn(Date, "now").mockReturnValue(new Date(2026, 5, 30, 12).getTime());
  try {
    const old = scan(true, new Date(2026, 5, 16, 12, 30).toISOString());
    await withSetup(
      await render(() => <SnykScanColumn scan={old} scanning={false} active={false} dimmed={false} width={15} />),
      async t => {
        expect(t.frame()).toContain("16. Jun 12:30 ?");
      },
    );
  } finally {
    clock.mockRestore();
  }
});
