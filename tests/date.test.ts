/**
 * Test: verifies the formatRelativeDate function in date.ts.
 *
 * Covers all 7 time-range branches (just now, minutes, hours, yesterday,
 * days, same-year absolute, different-year absolute), and empty string guard.
 */
import { describe, expect, spyOn, test } from "bun:test";
import { createEffect, createRoot } from "solid-js";
import { tickClock } from "../src/tui/utils/clock";
import {
  formatClock,
  formatDateTime,
  formatDayLabel,
  formatGraphDate,
  formatRelativeDate,
} from "../src/tui/utils/date";

/** Create an ISO date string offset from now by the given milliseconds. */
const ago = (ms: number): string => new Date(Date.now() - ms).toISOString();

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

describe("formatGraphDate", () => {
  test("future dates use absolute graph formatting across the year boundary", () => {
    const clock = spyOn(Date, "now").mockReturnValue(new Date(2026, 11, 30, 12).getTime());
    try {
      expect(formatGraphDate(new Date(2026, 11, 31, 14, 5).toISOString())).toBe("31. Dec 14:05");
      expect(formatGraphDate(new Date(2027, 0, 1, 14, 5).toISOString())).toBe("01. Jan 2027");
      clock.mockReturnValue(new Date(2027, 0, 1, 12).getTime());
      expect(formatGraphDate(new Date(2027, 0, 1, 14, 5).toISOString())).toBe("01. Jan 14:05");
      expect(formatGraphDate(new Date(2026, 11, 31, 14, 5).toISOString())).toBe("31. Dec 2026");
      expect(formatGraphDate("")).toBe("");
      expect(formatGraphDate("invalid")).toBe("");
    } finally {
      clock.mockRestore();
    }
  });
});

describe("formatRelativeDate", () => {
  test("empty string returns empty string", () => {
    expect(formatRelativeDate("")).toBe("");
  });

  test("just now — less than 1 minute ago", () => {
    const result = formatRelativeDate(ago(10_000)); // 10 seconds ago
    expect(result).toBe("just now");
  });

  test("minutes ago — between 1 and 59 minutes", () => {
    const r5 = formatRelativeDate(ago(5 * MINUTE));
    expect(r5).toBe("5m ago");

    const r30 = formatRelativeDate(ago(30 * MINUTE));
    expect(r30).toBe("30m ago");

    const r59 = formatRelativeDate(ago(59 * MINUTE));
    expect(r59).toBe("59m ago");
  });

  test("hours ago — between 1 and 23 hours", () => {
    const r1 = formatRelativeDate(ago(1 * HOUR + MINUTE));
    expect(r1).toBe("1h ago");

    const r12 = formatRelativeDate(ago(12 * HOUR));
    expect(r12).toBe("12h ago");

    const r23 = formatRelativeDate(ago(23 * HOUR));
    expect(r23).toBe("23h ago");
  });

  test("yesterday — between 24 and 47 hours ago", () => {
    const result = formatRelativeDate(ago(36 * HOUR));
    expect(result).toBe("Yesterday");
  });

  test("days ago — between 2 and 6 days", () => {
    const r2 = formatRelativeDate(ago(2 * DAY));
    expect(r2).toBe("2d ago");

    const r6 = formatRelativeDate(ago(6 * DAY));
    expect(r6).toBe("6d ago");
  });

  test("same year absolute — 7+ days ago, same year", () => {
    // Use Jan 2 of the current year at a fixed time.
    // From Jan 10 onwards this is always >7 days ago and in the current year.
    // During Jan 1-9, Jan 2 may be <7 days ago, so the test would not exercise
    // the "same year absolute" branch — guard with a conditional and always
    // assert so the test is never vacuous.
    const now = new Date();
    const pastDate = new Date(now.getFullYear(), 0, 2, 14, 25);
    const diffMs = now.getTime() - pastDate.getTime();
    const diffDays = diffMs / (1000 * 60 * 60 * 24);

    if (diffDays >= 7) {
      const result = formatRelativeDate(pastDate.toISOString());
      const day = String(pastDate.getDate()).padStart(2, "0");
      const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
      const month = months[pastDate.getMonth()];
      const hours = String(pastDate.getHours()).padStart(2, "0");
      const mins = String(pastDate.getMinutes()).padStart(2, "0");
      expect(result).toBe(`${day}. ${month} ${hours}:${mins}`);
    } else {
      // Early January: no same-year date is >7 days ago — verify it falls into
      // the "days ago" bucket instead, so the test is never vacuous.
      const result = formatRelativeDate(pastDate.toISOString());
      expect(result).toMatch(/^\d+d ago$/);
    }
  });

  test("different year absolute — date from a previous year", () => {
    const pastDate = new Date(2023, 5, 15); // June 15, 2023
    const result = formatRelativeDate(pastDate.toISOString());
    expect(result).toBe("15. Jun 2023");
  });

  test("another different year format", () => {
    const pastDate = new Date(2021, 0, 3); // Jan 3, 2021
    const result = formatRelativeDate(pastDate.toISOString());
    expect(result).toBe("03. Jan 2021");
  });

  test("boundary: exactly 1 minute ago shows 1m ago", () => {
    const result = formatRelativeDate(ago(1 * MINUTE));
    expect(result).toBe("1m ago");
  });

  test("boundary: exactly 1 hour ago shows 1h ago", () => {
    // 60 minutes = 1 hour, diffDays < 1
    const result = formatRelativeDate(ago(1 * HOUR));
    expect(result).toBe("1h ago");
  });

  test("boundary: exactly 7 days ago uses absolute format", () => {
    const result = formatRelativeDate(ago(7 * DAY));
    // Should NOT be "7d ago" — 7 days triggers the absolute format
    expect(result).not.toContain("d ago");
    expect(result).not.toBe("Yesterday");
    // Should match "DD. Mon HH:MM" or "DD. Mon YYYY" pattern
    expect(result).toMatch(/^\d{2}\. \w{3} /);
  });
});

describe("formatRelativeDate edge cases", () => {
  test("a future date shows as a date, not 'just now'", () => {
    const clock = spyOn(Date, "now").mockReturnValue(new Date(2026, 5, 10, 12).getTime());
    try {
      expect(formatRelativeDate(new Date(2026, 5, 12, 9, 30).toISOString())).toBe("12. Jun 09:30");
      // A few seconds of clock skew is still "just now".
      expect(formatRelativeDate(new Date(2026, 5, 10, 12, 0, 20).toISOString())).toBe("just now");
    } finally {
      clock.mockRestore();
    }
  });

  test("a cached absolute date picks up its year once the year changes", () => {
    const clock = spyOn(Date, "now").mockReturnValue(new Date(2026, 11, 31, 12).getTime());
    const date = new Date(2026, 5, 15, 10, 30).toISOString();
    try {
      expect(formatRelativeDate(date)).toBe("15. Jun 10:30");
      clock.mockReturnValue(new Date(2027, 0, 1, 12).getTime());
      expect(formatRelativeDate(date)).toBe("15. Jun 2026");
    } finally {
      clock.mockRestore();
    }
  });
});

describe("formatRelativeDate cache lifecycle", () => {
  test("a future date turns relative once it has passed", () => {
    const start = new Date(2026, 5, 10, 12).getTime();
    const clock = spyOn(Date, "now").mockReturnValue(start);
    const date = new Date(start + 5 * 60_000).toISOString();
    try {
      expect(formatRelativeDate(date)).toBe("10. Jun 12:05");
      clock.mockReturnValue(start + 10 * 60_000);
      expect(formatRelativeDate(date)).toBe("5m ago");
    } finally {
      clock.mockRestore();
    }
  });

  test("an age moves on at its tier's tick, though the tick comes right after the age was read", () => {
    const at = (h: number, m: number, sec: number) => new Date(2026, 5, 10, h, m, sec).getTime();
    const clock = spyOn(Date, "now").mockReturnValue(at(12, 4, 30));
    const minutes = new Date(at(11, 59, 0)).toISOString();
    const hours = new Date(at(10, 5, 0)).toISOString();
    try {
      tickClock();
      expect(formatRelativeDate(minutes)).toBe("5m ago");
      expect(formatRelativeDate(hours)).toBe("1h ago");
      // 40 s later the minute ends, and with it the five minutes the coarse tier counts: both move on, though what
      // they were read as is 40 s old.
      clock.mockReturnValue(at(12, 5, 10));
      tickClock();
      expect(formatRelativeDate(minutes)).toBe("6m ago");
      expect(formatRelativeDate(hours)).toBe("2h ago");
    } finally {
      clock.mockRestore();
    }
  });

  test("a recent entry from last year is not reused right after New Year", () => {
    const clock = spyOn(Date, "now").mockReturnValue(new Date(2026, 11, 31, 23, 59, 40).getTime());
    const date = new Date(2026, 11, 31, 23, 50).toISOString();
    try {
      expect(formatRelativeDate(date)).toBe("9m ago");
      clock.mockReturnValue(new Date(2027, 0, 1, 0, 0, 10).getTime());
      expect(formatRelativeDate(date)).toBe("10m ago");
    } finally {
      clock.mockRestore();
    }
  });
});

describe("formatDayLabel and formatClock", () => {
  test("name today and yesterday before the date, other days by their date, day first, with the year only when it is another one", () => {
    const now = new Date(2026, 2, 2, 12, 0).getTime();
    expect(formatDayLabel(new Date(2026, 2, 2, 0, 5).getTime(), now)).toBe("Today · Mon, 2 Mar");
    expect(formatDayLabel(new Date(2026, 2, 1, 23, 59).getTime(), now)).toBe("Yesterday · Sun, 1 Mar");
    expect(formatDayLabel(new Date(2026, 1, 11, 9, 0).getTime(), now)).toBe("Wed, 11 Feb");
    expect(formatDayLabel(new Date(2025, 11, 31, 9, 0).getTime(), now)).toBe("Wed, 31 Dec 2025");
    expect(formatClock(new Date(2026, 2, 2, 9, 5).getTime())).toBe("09:05");
  });
});

test("a full date (a tooltip's, the details') reads as the graph's columns do, with its year, on a 24-hour clock", () => {
  expect(formatDateTime(new Date(2026, 8, 11, 13, 26).toISOString())).toBe("11. Sep 2026 13:26");
  expect(formatDateTime(new Date(2023, 0, 2, 0, 5).toISOString())).toBe("02. Jan 2023 00:05");
  expect(formatDateTime(new Date(2026, 8, 11, 0, 5).getTime())).toBe("11. Sep 2026 00:05");
  expect(formatDateTime("")).toBe("");
});

test("tiered clock ticks wake recent dates without waking older absolute dates until the day rolls over", () => {
  let now = new Date(2026, 5, 10, 12, 1, 0).getTime();
  const clock = spyOn(Date, "now").mockImplementation(() => now);
  tickClock(); // align internal clock buckets with mocked now
  const recentDate = new Date(now - 5 * MINUTE).toISOString();
  const oldDate = new Date(now - 30 * DAY).toISOString();
  let recentRuns = 0;
  let oldRuns = 0;
  let dispose!: () => void;
  try {
    createRoot(d => {
      dispose = d;
      createEffect(() => {
        formatRelativeDate(recentDate);
        recentRuns++;
      });
      createEffect(() => {
        formatRelativeDate(oldDate);
        oldRuns++;
      });
    });
    expect([recentRuns, oldRuns]).toEqual([1, 1]);
    now += MINUTE;
    tickClock();
    expect([recentRuns, oldRuns]).toEqual([2, 1]);
    now += DAY;
    tickClock();
    expect([recentRuns, oldRuns]).toEqual([3, 2]);
  } finally {
    dispose?.();
    clock.mockRestore();
  }
});
