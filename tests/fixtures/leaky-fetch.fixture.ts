/**
 * Run by fetch-guard.test.ts in its own `bun test`: the first test leaves `fetch` replaced, as a leaking test would, and
 * the last asks a server beyond this machine.
 */
import { expect, test } from "bun:test";

test("leaves fetch replaced", () => {
  globalThis.fetch = (async () => new Response("mocked")) as unknown as typeof fetch;
  expect(true).toBe(true);
});

test("gets the real fetch back", () => {
  expect((globalThis.fetch as unknown as Record<symbol, unknown>)[Symbol.for("codepulse.fetch-guard")]).toBe(true);
});

test("asks a server beyond this machine", async () => {
  // Refused as a network failure, which the code under test may well swallow: the test fails all the same.
  await fetch("https://api.github.com/repos/o/r/pulls").catch(() => null);
});
