/**
 * Test: verifies buildCommitLogArgs — the pure arg-building logic extracted
 * from getCommits in repo.ts.
 *
 * Covers: --skip, --max-count defaults, all branches without tool refs,
 * branch + "--" disambiguation, and option interactions.
 */
import { describe, expect, test } from "bun:test";
import { buildCommitLogArgs, RS } from "../src/core/git/log";
import { DEFAULT_MAX_COUNT } from "../src/core/settings/config";

/**
 * The expected --format value (mirrors GIT_LOG_FORMAT which is private).
 * We derive it from the RS constant so the test stays in sync.
 */
const EXPECTED_FORMAT = `%H${RS}%h${RS}%P${RS}%D${RS}%s${RS}%an${RS}%ae${RS}%aI${RS}%cn${RS}%ce${RS}%cI`;

describe("buildCommitLogArgs", () => {
  // ── Baseline ──────────────────────────────────────────────────────

  test("default options produce log + topo-order + full decorations + format + default max-count", () => {
    const args = buildCommitLogArgs({});
    expect(args).toEqual([
      "log",
      "--topo-order",
      "--decorate=full",
      `--format=${EXPECTED_FORMAT}`,
      `--max-count=${DEFAULT_MAX_COUNT}`,
      "--ignore-missing",
      "HEAD",
      "--",
    ]);
  });

  // ── maxCount ──────────────────────────────────────────────────────

  test("custom maxCount overrides DEFAULT_MAX_COUNT", () => {
    const args = buildCommitLogArgs({ maxCount: 50 });
    expect(args).toContain("--max-count=50");
    expect(args).not.toContain(`--max-count=${DEFAULT_MAX_COUNT}`);
  });

  test("maxCount of 1 is respected", () => {
    const args = buildCommitLogArgs({ maxCount: 1 });
    expect(args).toContain("--max-count=1");
  });

  // ── skip ──────────────────────────────────────────────────────────

  test("skip > 0 adds --skip argument", () => {
    const args = buildCommitLogArgs({ skip: 200 });
    expect(args).toContain("--skip=200");
  });

  test.each([
    ["skip = 0", { skip: 0 }],
    ["skip undefined", {}],
    ["negative skip", { skip: -5 }],
  ])("%s does NOT add --skip argument", (_label, options) => {
    const args = buildCommitLogArgs(options);
    const skipArgs = args.filter(a => a.startsWith("--skip"));
    expect(skipArgs.length).toBe(0);
  });

  // ── all ───────────────────────────────────────────────────────────

  test("all=true lists branches, remotes, tags and HEAD instead of --all", () => {
    const args = buildCommitLogArgs({ all: true });
    expect(args.slice(-6)).toEqual(["--branches", "--remotes", "--tags", "--ignore-missing", "HEAD", "--"]);
    expect(args).not.toContain("--all");
  });

  test("all=false reads the checked-out branch, and nothing before its first commit", () => {
    const args = buildCommitLogArgs({ all: false });
    expect(args).not.toContain("--branches");
    expect(args.slice(-3)).toEqual(["--ignore-missing", "HEAD", "--"]);
  });

  // ── branch ────────────────────────────────────────────────────────

  test("branch adds branch name followed by '--' for disambiguation", () => {
    const args = buildCommitLogArgs({ branch: "feature/foo" });
    const branchIdx = args.indexOf("feature/foo");
    const dashIdx = args.indexOf("--");
    expect(branchIdx).toBeGreaterThan(-1);
    expect(dashIdx).toBeGreaterThan(-1);
    expect(branchIdx).toBeLessThan(dashIdx);
  });

  test("branch does NOT add the all-branches revisions", () => {
    const args = buildCommitLogArgs({ branch: "main" });
    expect(args).not.toContain("--branches");
    expect(args).not.toContain("HEAD");
  });

  // ── all + branch interaction ──────────────────────────────────────

  test("all=true takes precedence over branch (branch is ignored)", () => {
    // In the code, `if (options.all)` is checked first, `else if (options.branch)`.
    const args = buildCommitLogArgs({ all: true, branch: "main" });
    expect(args).toContain("--branches");
    expect(args).not.toContain("main");
  });

  // ── combined options ──────────────────────────────────────────────

  test("skip + maxCount + all produces correct full args", () => {
    const args = buildCommitLogArgs({ maxCount: 100, skip: 300, all: true });
    expect(args).toEqual([
      "log",
      "--topo-order",
      "--decorate=full",
      `--format=${EXPECTED_FORMAT}`,
      "--max-count=100",
      "--skip=300",
      "--branches",
      "--remotes",
      "--tags",
      "--ignore-missing",
      "HEAD",
      "--",
    ]);
  });

  test("skip + maxCount + branch produces correct full args", () => {
    const args = buildCommitLogArgs({ maxCount: 50, skip: 100, branch: "develop" });
    expect(args).toEqual([
      "log",
      "--topo-order",
      "--decorate=full",
      `--format=${EXPECTED_FORMAT}`,
      "--max-count=50",
      "--skip=100",
      "develop",
      "--",
    ]);
  });
});
