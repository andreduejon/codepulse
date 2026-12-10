import { DASHBOARD_WINDOW_DAYS, type DashboardSettings, windowDaysLabel } from "../../core/dashboard-settings";
import { SETTING_EXPLANATIONS } from "../setting-explanations";
import type { SettingItem } from "./menu-items-types";

/**
 * The dashboard's own section: whether it shows and how far back it reads. Each saves at once. Its mode is the footer's
 * (a click, or `p`), as the Git view's are.
 */
export function buildDashboardItems(cfg: DashboardSettings, save: (next: DashboardSettings) => void): SettingItem[] {
  const next = <T>(options: readonly T[], label: (value: T) => string, chosen: string, fallback: T): T =>
    options.find(option => label(option) === chosen) ?? fallback;
  const items: SettingItem[] = [
    { kind: "header", label: "Dashboard" },
    {
      kind: "toggle",
      label: "Enabled",
      explanation: SETTING_EXPLANATIONS.dashboard,
      get: () => cfg.enabled,
      set: enabled => save({ ...cfg, enabled }),
    },
  ];
  if (!cfg.enabled) return items;
  return [
    ...items,
    {
      kind: "cycle",
      label: "Time window",
      explanation: SETTING_EXPLANATIONS.dashboardWindow,
      options: DASHBOARD_WINDOW_DAYS.map(windowDaysLabel),
      get: () => windowDaysLabel(cfg.windowDays),
      set: value => save({ ...cfg, windowDays: next(DASHBOARD_WINDOW_DAYS, windowDaysLabel, value, cfg.windowDays) }),
    },
  ];
}
