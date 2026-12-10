import { expect, mock, spyOn, test } from "bun:test";
import { createSignal } from "solid-js";
import type { SnykFinding, SnykScanResult } from "../../../core/snyk/types";
import { makeNavRef, makeSnykScan } from "../../../testing/fixtures";
import { testRender } from "../../../testing/render";
import { rgba, screenHelpers, withSetup } from "../../../testing/ui-harness";
import { settle } from "../../../testing/wait";
import { createThemeState, ThemeContext } from "../../context/theme";
import * as clipboard from "../../hooks/use-clipboard";
import { SnykDetailTab } from "./detail-tab";
import { finding } from "./test-findings";

const scanOf = (sha: string, findings: SnykFinding[]): SnykScanResult =>
  makeSnykScan({ sha, scannedAt: "2026-01-01T00:00:00Z", findings });

const kept = finding("SNYK-JS-MINIMIST-1", "minimist", "1.2.5");
const added = finding("SNYK-JS-LODASH-1", "lodash", "4.17.20");
const gone = finding("SNYK-JS-AXIOS-1", "axios", "0.21.0");
const PARENT = "b".repeat(40);

async function renderSnyk(
  baselineScan: SnykScanResult | null,
  filter?: string,
  stepsBack = 1,
  scan = scanOf("a".repeat(40), [kept, added]),
  width = 76,
) {
  const [cursor, setCursor] = createSignal(0);
  const actions: (string | null)[] = [];
  const navRef = makeNavRef();
  const theme = createThemeState();
  const setup = await testRender(
    () => (
      <ThemeContext.Provider value={theme}>
        <box width={width} flexDirection="column">
          <SnykDetailTab
            scan={scan}
            baseline={baselineScan ? { sha: PARENT, scan: baselineScan, stepsBack } : null}
            onScan={() => {}}
            takePendingFilter={() => filter ?? null}
            contentWidth={width}
            navRef={navRef}
            detailCursorIndex={cursor}
            detailFocused={() => true}
            setDetailCursorAction={a => actions.push(a)}
            setDetailCursorIndex={setCursor}
          />
        </box>
      </ThemeContext.Provider>
    ),
    { width: width + 4, height: 30 },
  );
  const s = screenHelpers(setup);
  await settle(setup);
  const color = (token: "foregroundMuted" | "severityHigh" | "backgroundElementActive") => rgba(theme.theme()[token]);
  return { ...setup, ...s, navRef, setCursor, settle: () => settle(setup), actions, color };
}

test("NEW and FIXED: folded trees after a blank line, compared with parent, muted under cursor, arrows keep heading color", async () => {
  await withSetup(await renderSnyk(scanOf(PARENT, [kept, gone])), async t => {
    expect(t.line("NEW")).toMatch(/▸ NEW\s+against parent bbbbbbb\s+1\s*$/);
    expect(t.line("FIXED")).toMatch(/▸ FIXED\s+against parent bbbbbbb\s+1\s*$/);
    expect(t.rows()[t.lineIndex("NEW") - 1]?.trim()).toBe("");
    expect(t.lineIndex("FIXED")).toBe(t.lineIndex("NEW") + 1);
    expect(t.rows().filter(l => l.includes("against parent"))).toHaveLength(2);
    expect(t.line("LODASH")).toMatch(/SNYK-JS-LODASH-1\s+new\s+7\.5/);
    expect(t.line("MINIMIST")).not.toMatch(/\bnew\b/);
    expect(t.lineIndex("AXIOS")).toBe(-1);

    // Muted headings + cursor highlight colors
    expect(t.spanOf("NEW")?.fg).toEqual(t.color("foregroundMuted"));
    expect(t.spanOf("FIXED")?.fg).toEqual(t.color("foregroundMuted"));
    expect(t.spanOf("against parent")?.fg).toEqual(t.color("foregroundMuted"));
    t.setCursor(4);
    await t.settle();
    expect(t.spanOf("HIGH", "▾")?.fg).toEqual(t.color("severityHigh"));
    expect(t.spanOf("HIGH", "HIGH")?.bg).toEqual(t.color("backgroundElementActive"));
    t.setCursor(8);
    await t.settle();
    expect(t.spanOf("FIXED")?.fg).toEqual(t.color("foregroundMuted"));
    expect(t.spanOf("FIXED", "▸")?.fg).toEqual(t.color("foregroundMuted"));
    expect(t.spanOf("FIXED", "FIXED")?.bg).toEqual(t.color("backgroundElementActive"));

    // Expand NEW and FIXED
    t.setCursor(7);
    await t.settle();
    t.navRef.activateCurrentItem();
    await t.settle();
    const underNew = t.rows().findIndex((l, i) => i > t.lineIndex("NEW") && l.includes("LODASH"));
    expect(underNew).toBe(t.lineIndex("NEW") + 1);
    expect(t.rows()[underNew]).not.toMatch(/\bnew\b/);
    t.setCursor(9);
    await t.settle();
    t.navRef.activateCurrentItem();
    await t.settle();
    expect(t.lineIndex("AXIOS")).toBeGreaterThan(t.lineIndex("FIXED"));
  });
});

test("filter words new/fixed, empty-filter FIXED muting, and zero-vuln commits with fixes", async () => {
  await withSetup(await renderSnyk(scanOf(PARENT, [kept, gone]), "minimist"), async t => {
    expect(t.line("FIXED")).toMatch(/· FIXED/);
    expect(t.spanOf("FIXED")?.fg).toEqual(t.color("foregroundMuted"));
  });

  await withSetup(await renderSnyk(scanOf(PARENT, [kept, gone]), "new"), async t => {
    expect(t.lineIndex("LODASH")).toBeGreaterThan(t.lineIndex("NEW"));
    expect(t.rows().filter(l => l.includes("LODASH"))).toHaveLength(1);
    expect(t.lineIndex("MINIMIST")).toBe(-1);
    expect(t.lineIndex("AXIOS")).toBe(-1);
    expect(t.line("new ")).toMatch(/new\s+1\/1\s*$/);
  });

  await withSetup(await renderSnyk(scanOf(PARENT, [kept, gone]), "fixed"), async t => {
    expect(t.lineIndex("LODASH")).toBe(-1);
    expect(t.lineIndex("AXIOS")).toBeGreaterThan(t.lineIndex("FIXED"));
    expect(t.line("fixed ")).toMatch(/fixed\s+1\/1\s*$/);
  });

  await withSetup(await renderSnyk(scanOf(PARENT, [gone]), "fixed", 1, scanOf("a".repeat(40), [])), async t => {
    expect(t.lineIndex("AXIOS")).toBeGreaterThan(t.lineIndex("FIXED"));
    expect(t.line("fixed ")).toMatch(/fixed\s+1\/1\s*$/);
  });
});

test("baseline edge cases: partial scan without failedTargets, older ancestor, zero diff, and no baseline", async () => {
  await withSetup(await renderSnyk({ ...scanOf(PARENT, [kept, gone]), partial: true, failedProjects: 1 }), async t => {
    expect(t.lineIndex("NEW")).toBe(-1);
    expect(t.lineIndex("FIXED")).toBe(-1);
    expect(t.line("LODASH")).not.toMatch(/\bnew\b/);
  });

  await withSetup(await renderSnyk(scanOf(PARENT, [kept, gone]), undefined, 3), async t => {
    expect(t.line("NEW")).toMatch(/▸ NEW\s+against bbbbbbb, 3 commits back\s+1\s*$/);
    expect(t.line("FIXED")).toMatch(/▸ FIXED\s+against bbbbbbb, 3 commits back\s+1\s*$/);
  });

  await withSetup(await renderSnyk(scanOf(PARENT, [kept, added])), async t => {
    expect(t.line("NEW")).toMatch(/· NEW\s+against parent bbbbbbb\s+0\s*$/);
    expect(t.line("FIXED")).toMatch(/· FIXED\s+against parent bbbbbbb\s+0\s*$/);
    expect(t.rows()[t.lineIndex("NEW") - 1]?.trim()).toBe("");
  });

  await withSetup(await renderSnyk(null), async t => {
    expect(t.lineIndex("NEW")).toBe(-1);
    expect(t.lineIndex("FIXED")).toBe(-1);
    expect(t.lineIndex("parent")).toBe(-1);
    expect(t.line("LODASH")).not.toMatch(/\bnew\b/);
  });
});

test("a selected package row shows its full coordinate, scrolling when it does not fit", async () => {
  const transitive = finding(
    "SNYK-JAVA-X-1",
    "org.example.very.long.groupname:vulnerable-artifact-with-a-long-name",
    "1.0",
    {
      dependencyType: "transitive",
      dependencyPath: [
        "org.example:app@1.0",
        "org.example.parent:direct-lib@2.0",
        "org.example.very.long.groupname:vulnerable-artifact-with-a-long-name@1.0",
      ],
    },
  );
  await withSetup(await renderSnyk(null, undefined, 1, scanOf("a".repeat(40), [transitive]), 50), async t => {
    t.setCursor(2);
    await t.settle();
    t.navRef.activateCurrentItem();
    await t.settle();
    expect(t.line("└─ ▾")).toContain("vulnerable-artifact-with-a-long-name");
    expect(t.line("└─ ▾")).not.toContain("org.example");
    t.setCursor(5);
    await t.settle();
    expect(t.line("└─ ▾")).toContain("org.example.very.long.groupname:");
  });
});

test("Copy JSON gives what the trees show: with fixed, the fixed findings and the scan they were in", async () => {
  const copy = mock((_text: string, _id: string) => {});
  const clipboardSpy = spyOn(clipboard, "useClipboard").mockImplementation(() => ({
    copiedId: () => null,
    copyToClipboard: copy,
  }));
  try {
    await withSetup(await renderSnyk(scanOf(PARENT, [gone]), "fixed", 1, scanOf("a".repeat(40), [])), async t => {
      t.setCursor(1);
      await t.settle();
      t.navRef.activateCurrentItem?.();
      const json = JSON.parse(copy.mock.calls[0]?.[0] ?? "{}");
      expect(json.findings).toEqual([]);
      expect(json.comparison).toEqual({ baseline: PARENT, new: [], fixed: [gone] });
    });
  } finally {
    clipboardSpy.mockRestore();
  }
});
