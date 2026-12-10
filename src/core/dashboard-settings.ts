export const DASHBOARD_WINDOW_DAYS = [1, 3, 7, 10, 30] as const;
export type DashboardWindowDays = (typeof DASHBOARD_WINDOW_DAYS)[number];
export const DASHBOARD_MODES = ["most recent", "problems first", "problems only"] as const;
export type DashboardMode = (typeof DASHBOARD_MODES)[number];

export interface DashboardSettings {
  enabled: boolean;
  windowDays: DashboardWindowDays;
  mode: DashboardMode;
}

export const DEFAULT_DASHBOARD_SETTINGS: DashboardSettings = { enabled: true, windowDays: 7, mode: "most recent" };

export function dashboardSettings(raw: Partial<DashboardSettings> = {}): DashboardSettings {
  return {
    enabled: raw.enabled ?? DEFAULT_DASHBOARD_SETTINGS.enabled,
    windowDays: raw.windowDays ?? DEFAULT_DASHBOARD_SETTINGS.windowDays,
    mode: raw.mode ?? DEFAULT_DASHBOARD_SETTINGS.mode,
  };
}

export const nextDashboardMode = (mode: DashboardMode): DashboardMode =>
  DASHBOARD_MODES[(DASHBOARD_MODES.indexOf(mode) + 1) % DASHBOARD_MODES.length] as DashboardMode;

export const windowDaysLabel = (days: DashboardWindowDays): string => `${days}d`;
