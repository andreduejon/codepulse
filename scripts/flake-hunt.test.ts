import { expect, test } from "bun:test";
import { failuresOf, flakeReport } from "./flake-hunt";

const run = (...lines: string[]) =>
  [
    "bun test v1.4.3",
    "",
    ...lines,
    "",
    " 2370 pass",
    " 1 fail",
    "Ran 2371 tests across 235 files. [178.67s]",
    `flake-hunt: bun exited with ${lines.some(line => line.startsWith("(fail)")) ? 1 : 0}`,
  ].join("\n");

test("a failed test is named with its file", () => {
  const output = run(
    "src/tui/providers/snyk/detail-tab.test.tsx:",
    "(fail) Snyk detail tab > a selected package row shows its full coordinate [812.31ms]",
    "src/tui/components/hover-tip.test.tsx:",
    "(pass) the tooltip opens at once [3.00ms]",
  );
  expect(failuresOf(output)).toEqual([
    "src/tui/providers/snyk/detail-tab.test.tsx > Snyk detail tab > a selected package row shows its full coordinate",
  ]);
});

test("a test cut at its time limit and an error between tests count, with the file they happened in", () => {
  const output = run(
    "scripts/demo/demo.test.ts:",
    "(fail) bun run demo --play > plays the steps [180001.18ms]",
    "  ^ this test timed out after 180000ms.",
    "",
    "# Unhandled error between tests",
    "-------------------------------",
    "error: expect(received).toBe(expected)",
  );
  expect(failuresOf(output)).toEqual([
    "scripts/demo/demo.test.ts > bun run demo --play > plays the steps",
    "scripts/demo/demo.test.ts > an error between tests",
  ]);
});

test("a run that ended without Bun's summary (cut, crashed) counts as a failure of its own", () => {
  const cut = ["bun test v1.4.3", "", "src/tui/app/app-cache.test.tsx:", "(pass) opens [2.00ms]"].join("\n");
  expect(failuresOf(cut)).toEqual(["the run ended before Bun's summary (cut or crashed)"]);
});

test("the report lists each test that failed, how often, most often first; no failure says so", () => {
  const runs = [
    run("a.test.ts:", "(fail) one [1.00ms]", "b.test.ts:", "(fail) two [1.00ms]"),
    run("b.test.ts:", "(fail) two [1.00ms]"),
    run("a.test.ts:", "(pass) one [1.00ms]"),
  ];
  expect(flakeReport(runs, "windows-11-arm")).toEqual({
    failed: true,
    markdown: [
      "## Flake hunt: 3 runs on windows-11-arm",
      "",
      "2 tests failed at least once:",
      "",
      "| Failed | Test |",
      "|--------|------|",
      "| 2 of 3 | b.test.ts > two |",
      "| 1 of 3 | a.test.ts > one |",
    ].join("\n"),
  });
  expect(flakeReport([runs[2] as string], "windows-11-arm")).toEqual({
    failed: false,
    markdown: "## Flake hunt: 1 run on windows-11-arm\n\nNo test failed.",
  });
});

test("a run Bun exited from unsuccessfully fails the report, though no test failed by name", () => {
  const passed = run("a.test.ts:", "(pass) one [1.00ms]");
  const exited = passed.replace("bun exited with 0", "bun exited with 1");
  expect(failuresOf(exited)).toEqual(["Bun exited with 1 though no test failed by name"]);
  expect(flakeReport([passed, exited], "windows-11-arm").failed).toBe(true);
  // On Windows, Bun's lines end in \r\n.
  expect(failuresOf(passed.replaceAll("\n", "\r\n"))).toEqual([]);
  const unkept = passed.replace(/\nflake-hunt: .*$/, "");
  expect(failuresOf(unkept)).toEqual(["the run's exit status was not kept"]);
});

test("the golden plays after the suite: each play that failed, and plays cut or failing without a name", () => {
  const suite = run("a.test.ts:", "(pass) one [1.00ms]");
  const golden = (...lines: string[]) => [suite, "flake-hunt: golden plays", ...lines].join("\n");
  const passed = golden("$ bun run scripts/demo/golden.ts", "✓ end-to-end", "flake-hunt: golden exited with 0");
  expect(failuresOf(passed)).toEqual([]);
  expect(failuresOf(passed.replaceAll("\n", "\r\n"))).toEqual([]);
  const failed = golden(
    "✗ views-compact (the graph's compact details and the Dashboard: each keeps its own, away and back)",
    "=== shot 3: back (160x45) ===",
    "✗ openshift-cached: the play failed (exit 1)",
    "flake-hunt: golden exited with 1",
  );
  expect(failuresOf(failed)).toEqual(["demo:golden > views-compact", "demo:golden > openshift-cached"]);
  expect(failuresOf(golden("✓ end-to-end"))).toEqual([
    "the golden plays ended before their exit status (cut or crashed)",
  ]);
  expect(failuresOf(golden("flake-hunt: golden exited with 2"))).toEqual([
    "demo:golden exited with 2 though no play failed by name",
  ]);
});

test("on GitHub Actions: files come in ::group:: lines, and the summary repeats each failure without its file", () => {
  const output = [
    "bun test v1.4.3",
    "::group::scripts\\demo\\demo.test.ts:",
    "(fail) on the dashboard, a running build shows as running [50930.27ms]",
    "::endgroup::",
    "::group::src\\tui\\providers\\github-actions\\use-github-ci.test.ts:",
    "(fail) a failed job gets its annotations once [66.14ms]",
    "::endgroup::",
    "::group::src\\tui\\providers\\snyk\\use-snyk.test.ts:",
    "(pass) scans [1.00ms]",
    "::endgroup::",
    "",
    "2 tests failed:",
    "(fail) on the dashboard, a running build shows as running [50930.27ms]",
    "(fail) a failed job gets its annotations once [66.14ms]",
    "",
    " 2398 pass",
    " 2 fail",
    "Ran 2400 tests across 238 files. [600.00s]",
  ].join("\n");
  expect(failuresOf(output)).toEqual([
    "scripts\\demo\\demo.test.ts > on the dashboard, a running build shows as running",
    "src\\tui\\providers\\github-actions\\use-github-ci.test.ts > a failed job gets its annotations once",
  ]);
});
