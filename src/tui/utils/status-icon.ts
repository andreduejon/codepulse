import type { StatusCategory } from "../../core/status";

/**
 * The character the terminal draws for a status: ✓ passed, ✗ failed, ● running (and queued, muted), ○ cancelled,
 * – skipped.
 */
export function statusIcon(category: StatusCategory): string {
  switch (category) {
    case "pass":
      return "✓";
    case "fail":
      return "✗";
    case "running":
    case "queued":
      return "●";
    case "cancelled":
      return "○";
    case "skipped":
      return "–";
    default:
      return "?";
  }
}
