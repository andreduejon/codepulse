import { abortError, isAbortError, sleep } from "../core/abort";
import { addDebugEvent, type DebugEventSource, redactDebugValue } from "../core/debug-events";
import { monotonicNow } from "../core/monotonic";

export interface FetchWithRetryOptions {
  /** The longest silence of the body, and the wait for the headers unless `headersTimeoutMs` is given. Infinity: none. */
  timeoutMs: number;
  /** The longest wait for the headers, when it isn't `timeoutMs`: a stream that may stay quiet long still starts soon. */
  headersTimeoutMs?: number;
  attempts: number;
  retryDelayMs: number;
  timeoutMessage: string;
}

function requestMessage(url: string, init: RequestInit): string {
  const method = init.method ?? "GET";
  try {
    const parsed = new URL(url);
    return redactDebugValue(`${method} ${parsed.pathname}${parsed.search}`);
  } catch {
    return redactDebugValue(`${method} ${url}`);
  }
}

export function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

export async function runLimited<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>,
  signal?: AbortSignal,
): Promise<void> {
  let index = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      if (signal?.aborted) throw abortError(signal);
      const item = items[index++];
      await worker(item);
    }
  });
  await Promise.all(workers);
}

/**
 * A request with a timeout. The timeout and the caller's cancel cover the body too, not only the headers: a server can
 * send its headers and then stall. While the body arrives the timeout counts silence, so a large log that keeps coming
 * is read whole. The wait for the headers can have a limit of its own (`headersTimeoutMs`).
 */
export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  opts: FetchWithRetryOptions,
): Promise<Response> {
  const ctrl = new AbortController();
  const timeout = () => ctrl.abort(new Error(opts.timeoutMessage));
  const arm = (ms: number) => (Number.isFinite(ms) ? setTimeout(timeout, ms) : undefined);
  let timer = arm(opts.headersTimeoutMs ?? opts.timeoutMs);
  const externalSignal = init.signal;
  const onAbort = () => ctrl.abort(externalSignal?.reason);
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    externalSignal?.removeEventListener("abort", onAbort);
  };

  if (externalSignal) {
    if (externalSignal.aborted) ctrl.abort(externalSignal.reason);
    else externalSignal.addEventListener("abort", onAbort, { once: true });
  }

  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: ctrl.signal });
  } catch (error) {
    finish();
    throw error;
  }
  clearTimeout(timer);
  timer = arm(opts.timeoutMs);
  if (!res.body) {
    finish();
    return res;
  }
  const reader = res.body.getReader();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const chunk = await reader.read();
        if (chunk.done) {
          finish();
          controller.close();
          return;
        }
        clearTimeout(timer);
        timer = arm(opts.timeoutMs);
        controller.enqueue(chunk.value);
      } catch (error) {
        finish();
        controller.error(ctrl.signal.aborted && ctrl.signal.reason instanceof Error ? ctrl.signal.reason : error);
      }
    },
    cancel(reason) {
      finish();
      return reader.cancel(reason);
    },
  });
  return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
}

/** Statuses whose answer has no body: a Response with one can't be made for them. */
const NO_BODY = new Set([101, 204, 205, 304]);

/**
 * The answer read whole now, inside its attempt: an error's answer (often never read, and its timeout and the caller's
 * cancel would wait on it), and a JSON one (a body that stalls after its headers is asked again, as one that never came).
 * A log streams instead: it can be large, and the timeout counts only its silences.
 */
async function readWhole(res: Response): Promise<Response> {
  if (!res.body || NO_BODY.has(res.status)) return res;
  if (res.ok && !/json/i.test(res.headers.get("content-type") ?? "")) return res;
  const body = await res.arrayBuffer();
  return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
}

export async function fetchWithRetry(
  url: string,
  init: RequestInit = {},
  opts: FetchWithRetryOptions,
  source: DebugEventSource = "error",
): Promise<Response> {
  let lastError: unknown = null;
  const started = monotonicNow();
  const message = requestMessage(url, init);
  for (let attempt = 1; attempt <= opts.attempts; attempt++) {
    try {
      const res = await fetchWithTimeout(url, init, opts);
      if (!isRetryableStatus(res.status) || attempt === opts.attempts) {
        const read = await readWhole(res).catch(error => {
          if (isAbortError(error, init.signal) || res.ok) throw error;
          // An error's status says more than its body that failed: it stays, without the body.
          return new Response(null, { status: res.status, statusText: res.statusText, headers: res.headers });
        });
        addDebugEvent({ source, message, status: String(res.status), durationMs: monotonicNow() - started });
        return read;
      }
      // Retried: this answer is not read, so close it.
      await res.body?.cancel().catch(() => {});
    } catch (err) {
      if (isAbortError(err, init.signal)) throw err;
      lastError = err;
      if (attempt === opts.attempts) {
        addDebugEvent({
          source: "error",
          message: redactDebugValue(err instanceof Error ? err.message : String(err)),
          durationMs: monotonicNow() - started,
        });
        throw err;
      }
    }
    await sleep(opts.retryDelayMs * attempt, init.signal);
  }
  throw lastError;
}
