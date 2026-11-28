/**
 * Test preload: every test leaves `fetch` as it found it. Bun runs all test files in one process with one global, so a
 * test that leaves a mock in place answers every later test's requests with it: the HTTP tests that talk to a local
 * server then fail at once, in whichever file comes next. A test that does leaves fails, saying so, and the real
 * `fetch` is put back for the tests after it.
 */
import { afterEach } from "bun:test";

const realFetch = globalThis.fetch;

afterEach(() => {
  if (globalThis.fetch === realFetch) return;
  globalThis.fetch = realFetch;
  throw new Error("This test left globalThis.fetch replaced: put the real one back when it ends (try/finally).");
});
