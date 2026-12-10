import type { DialogId } from "../app/ui-state";

export function appKeysDrive(dialog: DialogId): boolean {
  return dialog == null || dialog === "detail" || dialog === "dashboard-event";
}
