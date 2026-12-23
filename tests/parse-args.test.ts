/**
 * Test: verifies parseArgs — CLI argument parsing logic.
 *
 * Covers: positional repo path, help/version, unknown flags.
 *
 * Note: --help, --version, and error paths call process.exit().
 * We mock process.exit to capture exit codes without terminating the test runner.
 */
import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { resolve } from "node:path";
import { parseArgs, parseScanArgs } from "../src/cli/parse-args";

/** Fake argv prefix: parseArgs slices from index 2. */
const ARGV_PREFIX = ["node", "codepulse"];

/** Save original process.exit so we can restore it. */
const originalExit = process.exit;

let lastExitCode: number | undefined;

function expectParseArgsExit(argv: string[], code: number): void {
  const errorSpy = spyOn(console, "error").mockImplementation(() => {});
  const logSpy = spyOn(console, "log").mockImplementation(() => {});
  try {
    expect(() => parseArgs(argv)).toThrow("process.exit");
    expect(lastExitCode).toBe(code);
  } finally {
    errorSpy.mockRestore();
    logSpy.mockRestore();
  }
}

beforeEach(() => {
  lastExitCode = undefined;
  // Mock process.exit to throw instead of terminating
  process.exit = ((code?: number) => {
    lastExitCode = code ?? 0;
    throw new Error(`process.exit(${code})`);
  }) as never;
});

afterEach(() => {
  process.exit = originalExit;
});

describe("parseArgs", () => {
  test("no arguments yields cwd repo path", () => {
    const opts = parseArgs([...ARGV_PREFIX]);
    expect(opts.repoPath).toBe(process.cwd());
  });

  // ── --help / --version ────────────────────────────────────────────

  test.each(["--help", "-h", "--version", "-v"])("%s exits with code 0", flag => {
    expectParseArgsExit([...ARGV_PREFIX, flag], 0);
  });

  // ── Positional repo path ──────────────────────────────────────────

  test("positional absolute path sets repoPath", () => {
    const path = resolve("/tmp/my-repo");
    const opts = parseArgs([...ARGV_PREFIX, path]);
    expect(opts.repoPath).toBe(path);
  });

  test("positional relative path is resolved against cwd", () => {
    const opts = parseArgs([...ARGV_PREFIX, "my-repo"]);
    expect(opts.repoPath).toBe(resolve(process.cwd(), "my-repo"));
  });

  // ── Unknown flags ─────────────────────────────────────────────────

  test("unknown flag exits with code 1", () => {
    expectParseArgsExit([...ARGV_PREFIX, "--unknown"], 1);
  });

  test("removed startup flags now error", () => {
    for (const flag of ["--branch", "-b", "--max-count", "-n", "--theme", "--path", "--no-all"]) {
      expectParseArgsExit([...ARGV_PREFIX, flag], 1);
      lastExitCode = undefined;
    }
  });
});

describe("parseScanArgs", () => {
  test("a repository, branches named (repeatable, with or without =) and --fetch", () => {
    expect(parseScanArgs(["--snyk", "repo", "--branch", "main", "--branch=feature/x", "--fetch"])).toEqual({
      kind: "scan",
      repoPaths: [resolve("repo")],
      all: false,
      branches: ["main", "feature/x"],
      fetch: true,
    });
    const plain = { kind: "scan", all: false, branches: [], fetch: false } as const;
    expect(parseScanArgs(["--snyk"])).toEqual({ ...plain, repoPaths: [process.cwd()] });
    // Several repositories, each once.
    expect(parseScanArgs(["a", "--snyk", "b", "./a"])).toEqual({ ...plain, repoPaths: [resolve("a"), resolve("b")] });
    expect(parseScanArgs(["--all", "--snyk"])).toEqual({ ...plain, all: true, repoPaths: [] });
  });

  test("help, and what it can't read says why", () => {
    expect(parseScanArgs(["--fetch", "-h"])).toEqual({ kind: "help" });
    expect(parseScanArgs([])).toEqual({ kind: "error", message: "Name what to scan: --snyk." });
    expect(parseScanArgs(["repo", "--fetch"])).toEqual({ kind: "error", message: "Name what to scan: --snyk." });
    expect(parseScanArgs(["--branch"])).toEqual({ kind: "error", message: "--branch needs a branch name." });
    expect(parseScanArgs(["--branch", "--fetch"])).toEqual({ kind: "error", message: "--branch needs a branch name." });
    expect(parseScanArgs(["--every"])).toEqual({ kind: "error", message: "Unknown option: --every" });
    expect(parseScanArgs(["--all"])).toEqual({ kind: "error", message: "Name what to scan: --snyk." });
    expect(parseScanArgs(["a", "--all", "--snyk"])).toEqual({
      kind: "error",
      message: "--all scans every repository codepulse knows. Leave the paths out.",
    });
  });
});
