/**
 * What changed since the branch's analysis before: the direction the value went, and whether that is better. More
 * coverage is better, more issues or duplication worse; a rating nearer A is better, and goes up. Unchanged, or
 * nothing to compare with, is no change.
 */
import type { SonarRating } from "./types";

export interface SonarChange {
  direction: "up" | "down";
  better: boolean;
}

/** What a measure is: whether its higher values are better. */
export type SonarMeasureKind = "rating" | "coverage" | "count" | "duplication";

const rank = (rating: SonarRating) => "ABCDE".indexOf(rating);

export function sonarChange(
  kind: SonarMeasureKind,
  now: number | SonarRating | null | undefined,
  before: number | SonarRating | null | undefined,
): SonarChange | null {
  if (now === null || now === undefined || before === null || before === undefined) return null;
  if (kind === "rating") {
    if (typeof now !== "string" || typeof before !== "string" || now === before) return null;
    const better = rank(now) < rank(before);
    return { direction: better ? "up" : "down", better };
  }
  if (typeof now !== "number" || typeof before !== "number" || now === before) return null;
  const up = now > before;
  return { direction: up ? "up" : "down", better: kind === "coverage" ? up : !up };
}
