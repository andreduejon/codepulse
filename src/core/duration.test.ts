import { expect, test } from "bun:test";
import { formatDuration } from "./duration";

test("a malformed time shows no duration, not NaNs", () => {
  expect(formatDuration("not a time", "2026-01-01T00:00:10Z")).toBe("");
  expect(formatDuration("2026-01-01T00:00:00Z", "not a time")).toBe("");
  expect(formatDuration("2026-01-01T00:00:00Z", "2026-01-01T00:02:30Z")).toBe("2m 30s");
});
