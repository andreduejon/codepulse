/**
 * The flake hunt (.github/workflows/flake-hunt.yml, run by hand): the suite and the golden plays several times on one
 * runner, each run's output kept, then every test or play that failed at least once listed with how often. Before a
 * release it lists none.
 *
 *   bun scripts/flake-hunt.ts <runner> <output>...    prints the report as Markdown; exits with 1 if a test failed
 *
 * Each output ends the suite with the line `flake-hunt: bun exited with <status>`, which the workflow adds; then come
 * `flake-hunt: golden plays`, the plays' output and `flake-hunt: golden exited with <status>`.
 */

/** A file's header: `path.test.ts:`, inside `::group::` on GitHub Actions. */
const FILE = /^(?:::group::)?(\S.*\.test\.tsx?):$/;
/** Bun's closing summary, `2 tests failed:`: it repeats each failure without its file, so it is not read. */
const SUMMARY_FAILURES = /^\d+ tests? failed:$/;
const FAILED = /^\(fail\) (.+?)(?: \[[\d.]+m?s\])?$/;
const BETWEEN_TESTS = /^# Unhandled error between tests/;
const SUMMARY = /^Ran \d+ tests? across \d+ files?\./m;
const CUT = "the run ended before Bun's summary (cut or crashed)";
/** The workflow's last line for each run: Bun's exit status, which its output alone may not show. */
const EXIT = /^flake-hunt: bun exited with (\d+)\r?$/m;
/** The workflow's line before the golden plays' output, which follows the suite's. */
const GOLDEN = /^flake-hunt: golden plays\r?$/m;
/** A play that failed: `✗ name (what it covers)` or `✗ name: why`. */
const GOLDEN_FAILED = /^✗ ([\w-]+)/;
const GOLDEN_EXIT = /^flake-hunt: golden exited with (\d+)\r?$/m;

/**
 * The tests one run of `bun test` failed, each as `file > test`; an error between tests counts for its file. A run
 * that exited nonzero, or whose exit status wasn't kept, fails even when no test is named. The golden plays after it
 * count as `demo:golden > play`.
 */
export function failuresOf(output: string): string[] {
  const golden = GOLDEN.exec(output);
  const suite = golden ? output.slice(0, golden.index) : output;
  const failures: string[] = [];
  let file = "";
  for (const line of suite.split(/\r?\n/)) {
    if (SUMMARY_FAILURES.test(line.trim())) break;
    const header = FILE.exec(line);
    if (header) file = header[1] as string;
    const failed = FAILED.exec(line);
    if (failed) failures.push(`${file} > ${failed[1]}`);
    if (BETWEEN_TESTS.test(line)) failures.push(`${file} > an error between tests`);
  }
  if (!SUMMARY.test(suite)) failures.push(CUT);
  const status = EXIT.exec(suite)?.[1];
  if (failures.length === 0 && status !== "0") {
    failures.push(
      status === undefined
        ? "the run's exit status was not kept"
        : `Bun exited with ${status} though no test failed by name`,
    );
  }
  if (golden) failures.push(...goldenFailuresOf(output.slice(golden.index)));
  return failures;
}

/** The golden plays that failed; plays cut before their exit status, or failing without a name, fail too. */
function goldenFailuresOf(output: string): string[] {
  const failures = output.split(/\r?\n/).flatMap(line => {
    const failed = GOLDEN_FAILED.exec(line);
    return failed ? [`demo:golden > ${failed[1]}`] : [];
  });
  const status = GOLDEN_EXIT.exec(output)?.[1];
  if (status === undefined) failures.push("the golden plays ended before their exit status (cut or crashed)");
  else if (failures.length === 0 && status !== "0") {
    failures.push(`demo:golden exited with ${status} though no play failed by name`);
  }
  return failures;
}

/** The hunt's report: each test that failed in any run, how often, most often first. */
export function flakeReport(outputs: readonly string[], runner: string): { failed: boolean; markdown: string } {
  const counts = new Map<string, number>();
  for (const output of outputs) {
    for (const failure of new Set(failuresOf(output))) counts.set(failure, (counts.get(failure) ?? 0) + 1);
  }
  const runs = outputs.length;
  const title = `## Flake hunt: ${runs} ${runs === 1 ? "run" : "runs"} on ${runner}`;
  if (counts.size === 0) return { failed: false, markdown: `${title}\n\nNo test failed.` };
  const rows = [...counts]
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
    .map(([failure, count]) => `| ${count} of ${runs} | ${failure.replaceAll("|", "\\|")} |`);
  const tests = counts.size === 1 ? "1 test" : `${counts.size} tests`;
  return {
    failed: true,
    markdown: [title, "", `${tests} failed at least once:`, "", "| Failed | Test |", "|--------|------|", ...rows].join(
      "\n",
    ),
  };
}

if (import.meta.main) {
  const [runner, ...paths] = process.argv.slice(2);
  if (!runner || paths.length === 0) {
    console.error("Usage: bun scripts/flake-hunt.ts <runner> <output>...");
    process.exit(2);
  }
  const outputs = await Promise.all(paths.map(path => Bun.file(path).text()));
  const report = flakeReport(outputs, runner);
  console.log(report.markdown);
  process.exit(report.failed ? 1 : 0);
}
