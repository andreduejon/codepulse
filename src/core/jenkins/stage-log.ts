import { stripTimestamp } from "../ci/log-excerpt";

const PIPELINE_OPEN = /^\[Pipeline\] \{/;
const PIPELINE_CLOSE = /^\[Pipeline\] \}/;

/** A stage's part of the console, or why there is none: a stage in a parallel branch, or one the log does not have. */
export type StageLog = { log: string; missing?: undefined } | { log?: undefined; missing: "parallel" | "absent" };

const PIPELINE_BRANCH = /^\[Pipeline\] \{ \(Branch: /;

/**
 * One stage's part of a Pipeline console log: from its `[Pipeline] { (Name)` line to the `[Pipeline] }` that closes
 * it, nested blocks included (a running stage: up to the end). A stage inside a parallel branch has none: the
 * branches write to the console at the same time, so its block holds the other branches' lines too. Stages named
 * alike each have a block, in their order: `occurrence` is which one (`sameNamedBefore`).
 */
export function sliceStageLog(consoleLog: string, stageName: string, occurrence = 0): StageLog {
  const lines = consoleLog.split(/\r?\n/);
  // A log written with the Timestamper plugin starts each line with its time: the markers are read without it.
  const bare = lines.map(stripTimestamp);
  const marker = `[Pipeline] { (${stageName})`;
  let seen = 0;
  const start = bare.findIndex(line => line.trimEnd() === marker && seen++ === occurrence);
  if (start < 0) return { missing: "absent" };
  // The blocks open where the stage starts; closes are counted from the innermost, which is enough to know whether
  // a parallel branch is still open.
  const open: boolean[] = [];
  for (const line of bare.slice(0, start)) {
    if (PIPELINE_OPEN.test(line)) open.push(PIPELINE_BRANCH.test(line));
    else if (PIPELINE_CLOSE.test(line)) open.pop();
  }
  if (open.includes(true)) return { missing: "parallel" };
  let depth = 0;
  for (let index = start; index < lines.length; index++) {
    const line = bare[index] ?? "";
    if (PIPELINE_OPEN.test(line)) depth++;
    else if (PIPELINE_CLOSE.test(line)) depth--;
    if (depth === 0) return { log: lines.slice(start, index + 1).join("\n") };
  }
  return { log: lines.slice(start).join("\n").trimEnd() };
}

/** How many stages before the one with this id have its name: which of the console's blocks of that name is its. */
export function sameNamedBefore(stages: readonly { id: string | number; name: string }[], id: string | number): number {
  const at = stages.findIndex(stage => stage.id === id);
  return stages.slice(0, Math.max(0, at)).filter(stage => stage.name === stages[at]?.name).length;
}
