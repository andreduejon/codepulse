/** The end of a CI log as text to copy: what the Logs dialog shows of each line, the last lines only. */

import { stripTerminalControls } from "../../utils/terminal-text";

/** In a copied run, a log that could not be read: the rest is copied all the same. */
export const LOG_UNREADABLE = "The log could not be read.";

/** How many lines a copied run carries of its failed step's log. */
export const LOG_EXCERPT_LINES = 40;

/** A log line as the Logs dialog shows it: without terminal control codes and GitHub's or Jenkins's timestamp. */
export function stripTimestamp(line: string): string {
  return stripTerminalControls(line)
    .replace(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+Z\s?/, "")
    .replace(/^\[\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d+Z\]\s?/, "");
}

/**
 * The log's last lines, each as the Logs dialog shows it, blank ones and GitHub's group ends left out. `untilLastError`:
 * up to GitHub's last `##[error]` line, where the failed step ended (the job's clean-up steps follow it).
 */
export function logExcerpt(raw: string, options: { untilLastError?: boolean; lines?: number } = {}): string[] {
  let lines = raw.replace(/^﻿/, "").split("\n").map(stripTimestamp);
  if (options.untilLastError) {
    const last = lines.findLastIndex(line => line.startsWith("##[error]"));
    if (last >= 0) lines = lines.slice(0, last + 1);
  }
  const kept = lines.filter(line => line.trim() !== "" && !line.startsWith("##[endgroup]"));
  return kept.slice(-(options.lines ?? LOG_EXCERPT_LINES)).map(line => line.trimEnd());
}
