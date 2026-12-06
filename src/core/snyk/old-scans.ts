/**
 * Old scans: a scan says what was known when it ran. Snyk publishes new vulnerabilities every day, so a scan older than
 * the setting (`oldScanAfterDays`) shows its age in the warning colour: its counts may be fewer than a scan today's.
 */

/** The days a scan counts as recent, as Menu → Providers → Snyk cycles them. */
export const SNYK_OLD_SCAN_DAYS = [1, 3, 5, 7, 10, 14] as const;
export type SnykOldScanDays = (typeof SNYK_OLD_SCAN_DAYS)[number];
export const DEFAULT_SNYK_OLD_SCAN_DAYS: SnykOldScanDays = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Whether a scan (its time, ISO or in milliseconds) is older than `days` at `now`. An unreadable time is not old. */
export function isOldSnykScan(scannedAt: string | number, now: number, days: number): boolean {
  const time = typeof scannedAt === "number" ? scannedAt : Date.parse(scannedAt);
  return Number.isFinite(time) && now - time > days * DAY_MS;
}

/** A menu value (`7 days`) as days; one it doesn't know is the default. */
export function snykOldScanDaysOf(label: string): SnykOldScanDays {
  return SNYK_OLD_SCAN_DAYS.find(days => snykOldScanDaysLabel(days) === label) ?? DEFAULT_SNYK_OLD_SCAN_DAYS;
}

/** How the menu shows the days: `1 day`, `7 days`. */
export const snykOldScanDaysLabel = (days: number): string => `${days} ${days === 1 ? "day" : "days"}`;
