import type { SettingsReader } from "./settings/provider-section";
import { readTokenSource } from "./token";

export const PROVIDER_TEXT_MAX_LENGTH = 255;
export const HTTPS_URL_MAX_LENGTH = 2048;

export const PROVIDER_LIMIT_OPTIONS = [10, 20, 50] as const;
export type ProviderLimit = (typeof PROVIDER_LIMIT_OPTIONS)[number];
export const DEFAULT_PROVIDER_LIMIT: ProviderLimit = 20;

export const PROVIDER_CACHE_LIMIT_OPTIONS = [50, 100, 200, 500, 1000] as const;
export type ProviderCacheLimit = (typeof PROVIDER_CACHE_LIMIT_OPTIONS)[number];
export const DEFAULT_PROVIDER_CACHE_LIMIT: ProviderCacheLimit = 200;
/** Retired cache counts written by earlier versions: read as default without warning. */
const RETIRED_CACHE_LIMITS: readonly unknown[] = [10, 20];

/** A section's cache count as read from the file: one of the options, a retired one as the default (undefined). */
export function readProviderCacheLimit(
  reader: Pick<SettingsReader, "oneOf">,
  field: string,
  value: unknown,
): ProviderCacheLimit | undefined {
  return RETIRED_CACHE_LIMITS.includes(value) ? undefined : reader.oneOf(field, value, PROVIDER_CACHE_LIMIT_OPTIONS);
}

/** Parse a trimmed HTTPS URL without embedded credentials (and without query/hash unless `allowQuery`). */
export function parseHttpsUrl(value: string, allowQuery = false): URL | null {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > HTTPS_URL_MAX_LENGTH) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== "https:" || !url.hostname || url.username || url.password) return null;
    if (!allowQuery && (url.search || url.hash)) return null;
    return url;
  } catch {
    return null;
  }
}

export const isValidHttpsUrl = (value: string): boolean => parseHttpsUrl(value) !== null;

export function readHttpsUrl(reader: SettingsReader, field: string, value: unknown): string | undefined {
  const url = reader.text(field, value, HTTPS_URL_MAX_LENGTH);
  if (url === undefined) return undefined;
  if (isValidHttpsUrl(url)) return url;
  reader.warn(field, "must be a valid HTTPS URL");
  return undefined;
}

/** Shared polling-provider settings fields: enabled, token source/envVar, cacheLimit, fetchDepth, autoRefreshSeconds. */
export function readPollingSettings(raw: Record<string, unknown>, reader: SettingsReader) {
  return {
    ...readTokenSource(raw, reader),
    enabled: reader.boolean("enabled", raw.enabled),
    tokenEnvVar: reader.text("tokenEnvVar", raw.tokenEnvVar, PROVIDER_TEXT_MAX_LENGTH),
    cacheLimit: readProviderCacheLimit(reader, "cacheLimit", raw.cacheLimit),
    fetchDepth: reader.oneOf("fetchDepth", raw.fetchDepth, PROVIDER_LIMIT_OPTIONS),
    autoRefreshSeconds: reader.oneOf("autoRefreshSeconds", raw.autoRefreshSeconds, PROVIDER_AUTO_REFRESH_SECONDS),
  };
}

export const PROVIDER_AUTO_REFRESH_OPTIONS = ["off", "2m", "5m", "10m"] as const;
export const PROVIDER_AUTO_REFRESH_SECONDS = [0, 120, 300, 600] as const;
export type ProviderAutoRefreshSeconds = (typeof PROVIDER_AUTO_REFRESH_SECONDS)[number];
export const DEFAULT_PROVIDER_AUTO_REFRESH_SECONDS: ProviderAutoRefreshSeconds = 120;
export const PROVIDER_AUTO_REFRESH_MS: Record<(typeof PROVIDER_AUTO_REFRESH_OPTIONS)[number], number> = {
  off: 0,
  "2m": 120_000,
  "5m": 300_000,
  "10m": 600_000,
};
export const PROVIDER_MS_TO_LABEL: Record<number, string> = {
  0: "off",
  120000: "2m",
  300000: "5m",
  600000: "10m",
};

export const isProviderLimit = (value: unknown): value is ProviderLimit => value === 10 || value === 20 || value === 50;

export const isProviderCacheLimit = (value: unknown): value is ProviderCacheLimit =>
  PROVIDER_CACHE_LIMIT_OPTIONS.some(limit => limit === value);

export const cycleProviderLimit = (value: string): ProviderLimit => (value === "10" ? 10 : value === "50" ? 50 : 20);

export const cycleProviderCacheLimit = (value: string): ProviderCacheLimit =>
  PROVIDER_CACHE_LIMIT_OPTIONS.find(limit => String(limit) === value) ?? DEFAULT_PROVIDER_CACHE_LIMIT;

export function cycleAutoRefreshSeconds(value: string): ProviderAutoRefreshSeconds {
  const ms = PROVIDER_AUTO_REFRESH_MS[value as keyof typeof PROVIDER_AUTO_REFRESH_MS] ?? 120_000;
  return ms === 0 ? 0 : ms === 300_000 ? 300 : ms === 600_000 ? 600 : 120;
}
