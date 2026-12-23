import { expect, test } from "bun:test";
import { classifyLogLine, classifyMarkedLine, failureExcerpt, stripTimestamp } from "./log-excerpt";

/** A GitHub job log: each line stamped `2026-12-10T10:0M:SS.0000000Z`, at the minute and second given. */
const stamped = (lines: [string, string][]) =>
  `﻿${lines.map(([at, text]) => `2026-12-10T10:${at}.0000000Z ${text}`).join("\n")}\n`;

const filler = (at: string, count: number, word = "line") =>
  Array.from({ length: count }, (_, i): [string, string] => [at, `${word} ${i + 1}`]);

const INSTALL: [string, string][] = [
  ["01:00", "##[group]Run bun install"],
  ["01:00", "bun install"],
  ["01:00", "##[endgroup]"],
  ["01:01", "warn: error-prone peer dependency"],
  ["01:02", "installed 412 packages"],
];

test("the failed step's first error with its lines, and its end: an earlier step's error words stay out", () => {
  const log = stamped([
    ...INSTALL,
    ["02:00", "##[group]Run bun test"],
    ["02:00", "##[endgroup]"],
    ...filler("02:01", 30, "pass"),
    ["02:02", "error: request timed out after 30000ms"],
    ...filler("02:03", 40, "coverage"),
    ["02:04", "##[error]Process completed with exit code 1."],
    // The clean-up, in the step's last second: GitHub gives its times to the second.
    ["02:04", "Post job cleanup."],
  ]);
  const step = { start: Date.parse("2026-12-10T10:02:00Z"), end: Date.parse("2026-12-10T10:02:04Z") + 999 };
  const excerpt = failureExcerpt(log, { step, actions: true });
  expect(excerpt.scope).toBe("the step's lines");
  // Its number in the log as the Logs dialog numbers it: the byte order mark's line is line 1.
  expect(excerpt.firstErrorInExcerpt?.line).toBe(INSTALL.length + 2 + 30 + 1);
  // 10 lines before it, 19 after: with the 10 at the end, 40.
  expect(excerpt.firstErrorInExcerpt?.lines).toHaveLength(30);
  expect(excerpt.firstErrorInExcerpt?.lines[0]).toBe("pass 21");
  expect(excerpt.firstErrorInExcerpt?.index).toBe(10);
  expect(excerpt.firstErrorInExcerpt?.lines[10]).toBe("error: request timed out after 30000ms");
  expect(excerpt.firstErrorInExcerpt?.lines.at(-1)).toBe("coverage 19");
  expect(excerpt.end).toHaveLength(10);
  expect(excerpt.end.at(-1)).toBe("##[error]Process completed with exit code 1.");
  expect(JSON.stringify(excerpt)).not.toContain("error-prone");
  expect(JSON.stringify(excerpt)).not.toContain("Post job cleanup");
});

test("an error near the step's end is one stretch to the end, of at most 40 lines", () => {
  const log = stamped([...filler("02:01", 60, "pass"), ["02:02", "(fail) cart > rounds"], ...filler("02:03", 5, "ok")]);
  const excerpt = failureExcerpt(log, {
    step: { start: Date.parse("2026-12-10T10:02:00Z"), end: Date.parse("2026-12-10T10:03:00Z") },
  });
  expect(excerpt.end).toEqual([]);
  expect(excerpt.firstErrorInExcerpt?.index).toBe(10);
  expect(excerpt.firstErrorInExcerpt?.lines).toEqual([
    ...filler("", 10, "pass").map(([, text], i) => text.replace(/\d+$/, String(51 + i))),
    "(fail) cart > rounds",
    ...filler("", 5, "ok").map(([, text]) => text),
  ]);
});

test("a step without an error line gives its last 40 lines", () => {
  const log = stamped(filler("02:01", 50, "building"));
  expect(failureExcerpt(log)).toEqual({
    firstErrorInExcerpt: null,
    end: filler("", 40, "building").map((_, i) => `building ${i + 11}`),
  });
});

test("without the step's time, or with no line in it, the log up to GitHub's last error is read", () => {
  const log = stamped([
    ...INSTALL,
    ["02:00", "error: build failed"],
    ["02:01", "##[error]Process completed with exit code 1."],
    ["03:00", "Post job cleanup."],
  ]);
  for (const excerpt of [
    failureExcerpt(log, { actions: true }),
    failureExcerpt(log, { step: { start: 0, end: 1 }, actions: true }),
  ]) {
    expect(excerpt.firstErrorInExcerpt?.lines.at(-1)).toBe("##[error]Process completed with exit code 1.");
    expect(JSON.stringify(excerpt)).not.toContain("Post job cleanup");
  }
  // It says when the step's lines weren't found.
  expect(failureExcerpt(log, { step: { start: 0, end: 1 } }).scope).toBe("the whole log, the step's lines not found");
  expect(failureExcerpt(log).scope).toBeUndefined();
});

test("a step starts at its own heading: the step before's last lines, in the same second, stay out", () => {
  const log = stamped([
    ["02:00", "error: lint found 2 problems"],
    ["02:00", "##[group]Run bun test --bail"],
    ["02:00", "bun test --bail || echo 'error: tests failed'"],
    ["02:00", "shell: /usr/bin/bash -e {0}"],
    ["02:00", "##[endgroup]"],
    ["02:01", "(fail) cart > rounds"],
    ["02:02", "##[error]Process completed with exit code 1."],
  ]);
  const step = { start: Date.parse("2026-12-10T10:02:00Z"), end: Date.parse("2026-12-10T10:02:02Z") + 999 };
  const excerpt = failureExcerpt(log, { step, actions: true });
  expect(JSON.stringify(excerpt)).not.toContain("lint found");
  // The heading's script holds error words: its first error is the test's.
  expect(excerpt.firstErrorInExcerpt?.lines[excerpt.firstErrorInExcerpt.index]).toBe("(fail) cart > rounds");
  expect(excerpt.firstErrorInExcerpt?.lines[0]).toBe("##[group]Run bun test --bail");
});

test("a step that fails within its first second keeps its lines: the next step's heading in that second is not its", () => {
  const log = stamped([
    ["02:00", "##[group]Run test -f dist/index.js"],
    ["02:00", "##[endgroup]"],
    ["02:00", "##[error]Process completed with exit code 1."],
    // `if: failure()`: it starts in the same second.
    ["02:00", "##[group]Run actions/upload-artifact@v4"],
    ["02:00", "##[endgroup]"],
    ["02:01", "Uploaded 3 files"],
  ]);
  const step = { start: Date.parse("2026-12-10T10:02:00Z"), end: Date.parse("2026-12-10T10:02:00Z") + 999 };
  const excerpt = failureExcerpt(log, { step, actions: true });
  expect(excerpt.firstErrorInExcerpt?.lines).toEqual([
    "##[group]Run test -f dist/index.js",
    "##[error]Process completed with exit code 1.",
  ]);
  expect(JSON.stringify(excerpt)).not.toContain("upload-artifact");
});

test("a step that fails within its first second ends at the next step's heading, though that step fails too", () => {
  const log = stamped([
    ["02:00", "##[group]Run npm test"],
    ["02:00", "##[endgroup]"],
    ["02:00", "##[error]One test failed"],
    // `if: failure()`, in the same second, and failing as well.
    ["02:00", "##[group]Run ./collect-diagnostics.sh"],
    ["02:00", "##[endgroup]"],
    ["02:00", "##[error]Could not upload the diagnostic report"],
  ]);
  const step = { start: Date.parse("2026-12-10T10:02:00Z"), end: Date.parse("2026-12-10T10:02:00Z") + 999 };
  const excerpt = failureExcerpt(log, { step, actions: true });
  expect(excerpt.firstErrorInExcerpt?.lines).toEqual(["##[group]Run npm test", "##[error]One test failed"]);
  expect(JSON.stringify(excerpt)).not.toContain("diagnostic");
});

test("only a GitHub log ends at its last `##[error]` line", () => {
  const log = "build\n##[error]not GitHub's\nmore\n";
  expect(failureExcerpt(log).firstErrorInExcerpt?.lines.at(-1)).toBe("more");
  expect(failureExcerpt(log, { actions: true }).firstErrorInExcerpt?.lines.at(-1)).toBe("##[error]not GitHub's");
});

test("`failed,` reads as an error, `0 failed,` does not", () => {
  expect(failureExcerpt("ok\n3 passed, 0 failed, 1 skipped\n").firstErrorInExcerpt).toBeNull();
  expect(failureExcerpt("ok\nlint failed, 2 problems\n").firstErrorInExcerpt?.line).toBe(2);
});

test("a Jenkins stage's log is read whole, its first error found as the Logs dialog finds it", () => {
  const excerpt = failureExcerpt(
    "[Pipeline] { (Unit tests)\n[2026-12-10T10:02:00.000Z] Tests run: 3, Failures: 1\nFinished: FAILURE",
  );
  expect(excerpt.firstErrorInExcerpt).toEqual({
    // `Failures: 1` is a count, `FAILURE` the verdict.
    line: 3,
    index: 2,
    lines: ["[Pipeline] { (Unit tests)", "Tests run: 3, Failures: 1", "Finished: FAILURE"],
  });
});

test("a line is marked the same with the shortcut for normal lines as by every rule", () => {
  const lines = [
    ...["", "   ", "\t", "x\r", "step 00001: building module 3", "[INFO] BUILD SUCCESS", "123 tests"],
    ...["##[group]Run bun test", "##[endgroup]", "##[error]boom", "##[warning]hm", "##[GROUP]x"],
    ...["[Pipeline] { (Unit tests)", "[Pipeline] { (Branch: Unit tests)", "[pipeline] sh", "[Pipeline] }"],
    ...["(pass) error handling > works", "(fail) does a thing", "✕ broke", "× broke", "✓ passes", "FAIL src/a.test.ts"],
    ...["  FAIL src/a.test.ts", "Tests: 0 failed, 3 passed", "1 failed", "Failure", "failures: 2", "No exceptions"],
    ...["    at Object.<anonymous> (a.ts:1:1)", " at x", "\u00a0at x", "AssertionFailedError: expected", "error\r"],
    ...["TimeoutException: x", "warning: deprecated", "Warning ", "WARNING:", "ERROR: x", "Error:", "errors"],
    ...["testFailureIsReported PASSED", "ＥＲＲＯＲ", "\u0085next line"],
  ];
  for (const line of lines) {
    const text = stripTimestamp(`\u001b[31m2026-12-10T10:01:00.0000000Z \u001b[0m${line}`);
    expect(text).toBe(line.replace(/[\r\u0085]/g, ""));
    expect([line, classifyLogLine(line)]).toEqual([line, classifyMarkedLine(line)]);
  }
});
