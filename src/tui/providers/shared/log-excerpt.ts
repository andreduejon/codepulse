/**
 * CI log lines as the Logs dialog reads them (each line's kind, without timestamps or terminal codes), and the part of
 * a failed step's log a copied run carries.
 */

import { stripTerminalControls } from "../../utils/terminal-text";

/** In a copied run, a log that could not be read: the rest is copied all the same. */
export const LOG_UNREADABLE = "The log could not be read.";

/** How many lines a copied run carries of a failed step's log, at most. */
export const LOG_EXCERPT_LINES = 40;
/** Of them, the lines before the step's first error, after it, and at the step's end. */
const BEFORE_ERROR = 10;
const AFTER_ERROR = 20;
const END_LINES = 10;

export type LogLineKind = "group" | "error" | "warning" | "normal" | "muted";

const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+Z\s?/;
const BRACKETED_TIMESTAMP = /^\[\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+Z\]\s?/;

/** A log line as the Logs dialog shows it: without terminal control codes and GitHub's or Jenkins's timestamp. */
export function stripTimestamp(line: string): string {
  return stripTerminalControls(line).replace(TIMESTAMP, "").replace(BRACKETED_TIMESTAMP, "");
}

/**
 * A Jenkins Pipeline block's opening, `[Pipeline] { (Unit tests)`: a heading with the block's name. A parallel branch
 * (`Branch: Unit tests`) opens its stage right after, so only the stage is a heading.
 */
const PIPELINE_BLOCK = /^\[Pipeline\]\s+\{\s+\((?!Branch: )(.+)\)\s*$/i;
/** `failed`, `error:`, `FAILED` at the end of a line; not `0 failed`. */
const FAILURE_WORD = /(?<!\b0 )\b(error|exception|failed|failure)\b(?:[: ]|$)/i;
/** An error or exception class with its message: `AssertionFailedError: expected…`, `TimeoutException: …`. */
const THROWABLE = /\b\w*(?:Error|Exception):/;
/** A test runner's failed test or file: Bun's `(fail)`, Jest's `✕`, Vitest's `×`, and `FAIL src/…`. */
const TEST_FAILURE = /^\s*(?:\(fail\)\s|[✕×]\s|FAIL\s)/;
/** A test runner's passing test (Bun's `(pass)`, Jest's `✓`, Gradle's `PASSED`): fine, whatever its name says. */
const TEST_PASS = /^\s*(?:\(pass\)\s|✓\s)|\sPASSED$/;

/** A log line as the Logs dialog marks it, or null for one it leaves out (blank, a group's end). */
export function classifyLogLine(line: string): { kind: LogLineKind; text: string } | null {
  if (line.startsWith("##[endgroup]") || line.trim() === "") return null;
  if (line.startsWith("##[group]")) return { kind: "group", text: line.slice("##[group]".length) };
  const block = PIPELINE_BLOCK.exec(line);
  if (block) return { kind: "group", text: block[1] };
  // The rest of the Pipeline markup is Jenkins plumbing: shown, but quiet.
  if (/^\[Pipeline\]/i.test(line)) return { kind: "muted", text: line };
  if (line.startsWith("##[error]")) return { kind: "error", text: line.slice("##[error]".length) };
  if (line.startsWith("##[warning]")) return { kind: "warning", text: line.slice("##[warning]".length) };
  // A test runner's verdict comes first: whatever the test's name says, it passed or it failed.
  if (TEST_PASS.test(line)) return { kind: "normal", text: line };
  if (TEST_FAILURE.test(line)) return { kind: "error", text: line };
  if (/\bwarning\b[: ]/i.test(line)) return { kind: "warning", text: line };
  if (/^error:/i.test(line) || /^\s+at\s/.test(line) || FAILURE_WORD.test(line) || THROWABLE.test(line))
    return { kind: "error", text: line };
  return { kind: "normal", text: line };
}

/** When a line was written, from its timestamp (GitHub's, or Jenkins's in brackets), or undefined. */
function lineTime(line: string): number | undefined {
  const stamp = /^\[?(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(\.\d+)?Z/.exec(line);
  if (!stamp) return undefined;
  // GitHub writes seven decimals: milliseconds are enough to place a line in a step.
  return Date.parse(`${stamp[1]}${(stamp[2] ?? "").slice(0, 4)}Z`);
}

/** The part of a failed step's log a copied run carries: where it first went wrong, and how it ended. */
/**
 * Where an excerpt's lines come from: what was read, whether the provider gave only part of it, and what the line
 * numbers count from. A reader (a person, a coding agent) needs it to know how far the excerpt goes.
 */
export interface LogOrigin {
  /** What was read: `job log`, `step log`, `stage's part of the console`, `whole console`. */
  source: string;
  /** Whether the provider gave only part of it: an earlier error may be in the part left out. */
  truncated: boolean;
  /** Which part was given, when truncated (`last 10 KB`). */
  selection?: string;
  /** What `firstErrorInExcerpt.line` counts from. */
  lineRelativeTo: string;
}

/** A log read whole (`job log`), or only its `selection` (`last 10 KB`). */
export const logOrigin = (source: string, selection?: string): LogOrigin =>
  selection
    ? { source, truncated: true, selection, lineRelativeTo: `start of the ${selection}` }
    : { source, truncated: false, lineRelativeTo: `start of the ${source}` };

export interface LogExcerpt {
  /**
   * The first line that reads as an error in what was read (as the Logs dialog's errors view finds it), with the lines
   * before and after it: from a truncated log, not necessarily where the failure began. `line` is its number counted
   * from the start of what was read (`lineRelativeTo`). Null when no line reads as an error.
   */
  firstErrorInExcerpt: { line: number; lines: string[] } | null;
  /** The step's last lines: empty when the first error's lines already reach its end. */
  end: string[];
}

/**
 * A failed step's excerpt: its first error with 10 lines before and 20 after, and its last 10 lines, at most 40 lines
 * (one stretch when they meet). Without an error line, its last 40 lines. `step` is the step's time, start and end in
 * ms: only the lines written then are read (each line without a timestamp goes with the one before it). Without
 * `step`, or with no line in it, the whole log is read. Either way it ends at GitHub's last `##[error]` line, where the
 * failed step ended.
 */
export function failureExcerpt(raw: string, step?: { start: number; end: number }): LogExcerpt {
  const lines = raw.replace(/^\ufeff/, "").split("\n");
  let at = 0;
  let until = lines.length;
  if (step) {
    let time: number | undefined;
    const inStep = lines.map(line => {
      time = lineTime(line) ?? time;
      return time !== undefined && time >= step.start && time <= step.end;
    });
    const first = inStep.indexOf(true);
    if (first >= 0) {
      at = first;
      until = inStep.lastIndexOf(true) + 1;
    }
  }
  // A failed step ends at its last `##[error]` line: what follows in the same second is the job's clean-up.
  const lastError = lines.slice(at, until).findLastIndex(line => stripTimestamp(line).startsWith("##[error]"));
  if (lastError >= 0) until = at + lastError + 1;
  const kept: { number: number; text: string; error: boolean }[] = [];
  for (let index = at; index < until; index++) {
    const text = stripTimestamp(lines[index] ?? "").trimEnd();
    const classified = classifyLogLine(text);
    if (classified) kept.push({ number: index + 1, text, error: classified.kind === "error" });
  }
  const texts = (from: number, to?: number) => kept.slice(from, to).map(line => line.text);
  const firstError = kept.findIndex(line => line.error);
  if (firstError < 0) return { firstErrorInExcerpt: null, end: texts(-LOG_EXCERPT_LINES) };
  const from = Math.max(0, firstError - BEFORE_ERROR);
  const to = firstError + AFTER_ERROR + 1;
  const endFrom = Math.max(0, kept.length - END_LINES);
  const line = kept[firstError]?.number ?? 0;
  // They meet: one stretch to the step's end, of at most 40 lines, the error in it.
  if (to >= endFrom)
    return { firstErrorInExcerpt: { line, lines: texts(Math.max(from, kept.length - LOG_EXCERPT_LINES)) }, end: [] };
  return { firstErrorInExcerpt: { line, lines: texts(from, to) }, end: texts(endFrom) };
}
