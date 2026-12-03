import { describe, expect, test } from "bun:test";
import {
  cycleProviderCacheLimit,
  cycleProviderLimit,
  DEFAULT_PROVIDER_CACHE_LIMIT,
  DEFAULT_PROVIDER_LIMIT,
  isProviderCacheLimit,
  isProviderLimit,
  PROVIDER_CACHE_LIMIT_OPTIONS,
  PROVIDER_LIMIT_OPTIONS,
  readProviderCacheLimit,
} from "./provider-settings";

describe("provider cache limits", () => {
  test("accepts and selects all bounded cache options with default 200", () => {
    expect(PROVIDER_CACHE_LIMIT_OPTIONS).toEqual([50, 100, 200, 500, 1000]);
    expect(DEFAULT_PROVIDER_CACHE_LIMIT).toBe(200);
    for (const limit of PROVIDER_CACHE_LIMIT_OPTIONS) {
      expect(isProviderCacheLimit(limit)).toBe(true);
      expect(cycleProviderCacheLimit(String(limit))).toBe(limit);
    }
  });

  test("rejects invalid cache values and falls back to 200 for unknown menu values", () => {
    for (const value of [undefined, null, "100", 0, -10, 10, 20, 30, 501, 2000, 10.5, NaN, Infinity]) {
      expect(isProviderCacheLimit(value)).toBe(false);
    }
    for (const value of ["", "20", "30", "2000", "100.0", " 100 "]) {
      expect(cycleProviderCacheLimit(value)).toBe(200);
    }
  });

  test("a count earlier versions offered (10, 20: 20 was written as the default) reads as the default, unwarned", () => {
    const warnings: string[] = [];
    const reader = {
      oneOf: <T>(field: string, value: unknown, options: readonly T[]) => {
        if (options.includes(value as T)) return value as T;
        warnings.push(field);
        return undefined;
      },
    };
    expect(readProviderCacheLimit(reader, "cacheLimit", 20)).toBeUndefined();
    expect(readProviderCacheLimit(reader, "cacheLimit", 10)).toBeUndefined();
    expect(readProviderCacheLimit(reader, "cacheLimit", 1000)).toBe(1000);
    expect(warnings).toEqual([]);
    expect(readProviderCacheLimit(reader, "cacheLimit", 30)).toBeUndefined();
    expect(warnings).toEqual(["cacheLimit"]);
  });

  test("keeps fetch limits at 10, 20, 50 with default 20", () => {
    expect(PROVIDER_LIMIT_OPTIONS).toEqual([10, 20, 50]);
    expect(DEFAULT_PROVIDER_LIMIT).toBe(20);
    for (const limit of PROVIDER_LIMIT_OPTIONS) {
      expect(isProviderLimit(limit)).toBe(true);
      expect(cycleProviderLimit(String(limit))).toBe(limit);
    }
    for (const limit of [100, 200, 500]) {
      expect(isProviderLimit(limit)).toBe(false);
      expect(cycleProviderLimit(String(limit))).toBe(20);
    }
  });
});
