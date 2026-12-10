import type { StatusCategory } from "../../core/status";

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
