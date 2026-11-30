/** Run by fetch-guard.test.ts in its own `bun test`: the first test leaves `fetch` replaced, as a leaking test would. */
import { expect, test } from "bun:test";

test("leaves fetch replaced", () => {
  globalThis.fetch = (async () => new Response("mocked")) as unknown as typeof fetch;
  expect(true).toBe(true);
});

test("gets the real fetch back", () => {
  expect(String(globalThis.fetch)).toContain("[native code]");
});
