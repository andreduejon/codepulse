import { expect, test } from "bun:test";
import { failuresOf, flakeReport } from "./flake-hunt";

const run = (...lines: string[]) =>
  ["bun test v1.4.3", "", ...lines, "", " 2370 pass", " 1 fail", "Ran 2371 tests across 235 files. [178.67s]"].join(
    "\n",
  );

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
