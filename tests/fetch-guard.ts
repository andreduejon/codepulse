/**
 * Test preload: every test leaves `fetch` as it found it, and no test reaches a server beyond this machine.
 *
 * Bun runs all test files in one process with one global, so a test that leaves a mock in place answers every later
 * test's requests with it: the HTTP tests that talk to a local server then fail at once, in whichever file comes next. A
 * test that does leaves fails, saying so, and the guarded `fetch` is put back for the tests after it.
 *
 * A request to any other host (a provider's real API, with a test's made-up token) is refused as a network failure
 * would be, and fails the test that made it, naming it: a test mocks every request its code makes.
 */
import { afterEach } from "bun:test";

const realFetch = globalThis.fetch;
const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]", "::1", "0.0.0.0"]);
const refused: string[] = [];

const guarded = Object.assign(
  (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    const url = input instanceof Request ? input.url : String(input);
    let host = "";
    try {
      host = new URL(url).hostname;
    } catch {}
    if (host && !LOCAL.has(host) && !host.endsWith(".localhost")) {
      refused.push(url);
      return Promise.reject(new TypeError(`Unable to connect. A test may not reach ${host}.`));
    }
    return realFetch(input, init);
  },
  { preconnect: realFetch.preconnect },
) as typeof fetch;
// Marked, so a test can tell the guarded fetch is back.
Object.defineProperty(guarded, Symbol.for("codepulse.fetch-guard"), { value: true });
globalThis.fetch = guarded;

afterEach(() => {
  const reached = refused.splice(0);
  if (globalThis.fetch !== guarded) {
    // Marked, so a test can tell the guarded fetch is back.
    Object.defineProperty(guarded, Symbol.for("codepulse.fetch-guard"), { value: true });
    globalThis.fetch = guarded;
    throw new Error("This test left globalThis.fetch replaced: put the real one back when it ends (try/finally).");
  }
  if (reached.length > 0)
    throw new Error(`This test asked a server beyond this machine (mock it): ${[...new Set(reached)].join(", ")}`);
});
