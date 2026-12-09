/**
 * Stale scans: a scan says what was known when it ran. Snyk publishes new vulnerabilities every day, so a scan older than
 * the setting (`staleAfterDays`) shows its age in the warning colour: its counts may be fewer than a scan today's.
 */

/** The days a scan counts as recent, as Menu → Providers → Snyk cycles them. */
export const SNYK_STALE_DAYS = [1, 3, 5, 7, 10, 14] as const;
export type SnykStaleDays = (typeof SNYK_STALE_DAYS)[number];
export const DEFAULT_SNYK_STALE_DAYS: SnykStaleDays = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Whether a scan (its time, ISO or in milliseconds) is older than `days` at `now`. An unreadable time is not old. */
export function isStaleSnykScan(scannedAt: string | number, now: number, days: number): boolean {
  const time = typeof scannedAt === "number" ? scannedAt : Date.parse(scannedAt);
  return Number.isFinite(time) && now - time > days * DAY_MS;
}

/** When a scan made at `time` (ms) goes stale. */
export const snykStaleAt = (time: number, days: number): number => time + days * DAY_MS;

/** A menu value (`7d`) as days; one it doesn't know is the default. */
export function snykStaleDaysOf(label: string): SnykStaleDays {
  return SNYK_STALE_DAYS.find(days => snykStaleDaysLabel(days) === label) ?? DEFAULT_SNYK_STALE_DAYS;
}

/** How the menu shows the days, as the Dashboard's Time window does: `7d`. */
export const snykStaleDaysLabel = (days: number): string => `${days}d`;
