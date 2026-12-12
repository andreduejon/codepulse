/**
 * Copying a CI run as JSON from its tree: what it needs is read first (the row says `fetching…`), then the clipboard
 * gets it (`✓ copied`), or the row says `✗ not copied` for as long as `✓ copied` would show. Stopped (another commit,
 * the tree gone), it says nothing.
 */
import { createSignal, onCleanup } from "solid-js";
import { isAbortError } from "../../../core/abort";
import { debugError } from "../../../core/banner";
import type { DebugEventSource } from "../../../core/debug-events";
import { useClipboard } from "../../hooks/use-clipboard";

/** How long `✗ not copied` shows: as long as `✓ copied`. */
const NOT_COPIED_MS = 1500;

export function useCopyRun(opts: { debugSource: () => DebugEventSource }) {
  const { copiedId, copyToClipboard } = useClipboard();
  const [copying, setCopying] = createSignal<ReadonlySet<string>>(new Set());
  const controllers = new Map<string, AbortController>();
  /** The run whose copy just failed. */
  const [notCopied, setNotCopied] = createSignal<string | null>(null);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const failed = (runId: string) => {
    setNotCopied(runId);
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => setNotCopied(null), NOT_COPIED_MS);
  };
  const done = (runId: string, ctrl: AbortController) => {
    if (controllers.get(runId) !== ctrl) return;
    controllers.delete(runId);
    setCopying(prev => {
      const next = new Set(prev);
      next.delete(runId);
      return next;
    });
  };

  /** Copies what `json` builds for the run, unless a copy of it is under way. */
  const copy = async (runId: string, clipboardId: string, json: (signal: AbortSignal) => Promise<string>) => {
    if (copying().has(runId)) return;
    const ctrl = new AbortController();
    controllers.set(runId, ctrl);
    setCopying(prev => new Set([...prev, runId]));
    setNotCopied(null);
    try {
      const text = await json(ctrl.signal);
      // Neither the clipboard nor the terminal took the text: said so, whatever an earlier copy showed.
      if (!ctrl.signal.aborted && (await copyToClipboard(text, clipboardId)) === false) failed(runId);
    } catch (error) {
      // Stopped (the commit or the repository changed): nothing to say.
      if (!ctrl.signal.aborted && !isAbortError(error)) {
        debugError(opts.debugSource(), error);
        failed(runId);
      }
    } finally {
      done(runId, ctrl);
    }
  };

  /** Stops every copy under way. */
  const stop = () => {
    for (const ctrl of controllers.values()) ctrl.abort();
    controllers.clear();
    setCopying(new Set<string>());
  };
  onCleanup(() => {
    stop();
    if (timer) clearTimeout(timer);
  });

  return {
    copy,
    stop,
    copying: (runId: string) => copying().has(runId),
    copied: (clipboardId: string) => copiedId() === clipboardId,
    notCopied: (runId: string) => notCopied() === runId,
  };
}
