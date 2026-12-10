export const SNYK_STALE_DAYS = [1, 3, 5, 7, 10, 14] as const;
export type SnykStaleDays = (typeof SNYK_STALE_DAYS)[number];
export const DEFAULT_SNYK_STALE_DAYS: SnykStaleDays = 7;

const DAY_MS = 24 * 60 * 60 * 1000;

export function isStaleSnykScan(scannedAt: string | number, now: number, days: number): boolean {
  const time = typeof scannedAt === "number" ? scannedAt : Date.parse(scannedAt);
  return Number.isFinite(time) && now - time > days * DAY_MS;
}

export const snykStaleAt = (time: number, days: number): number => time + days * DAY_MS;

export function snykStaleDaysOf(label: string): SnykStaleDays {
  return SNYK_STALE_DAYS.find(days => snykStaleDaysLabel(days) === label) ?? DEFAULT_SNYK_STALE_DAYS;
}

export const snykStaleDaysLabel = (days: number): string => `${days}d`;
