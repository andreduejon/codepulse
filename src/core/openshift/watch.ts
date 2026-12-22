import type { OpenShiftResource } from "./types";
import { OPENSHIFT_LOG_FOLLOW_MAX_CHARS, OPENSHIFT_LOG_FOLLOW_MAX_LINES } from "./types";

export interface OpenShiftWatchEvent {
  type: string;
  object: unknown;
}

export function parseOpenShiftWatchBuffer(buffer: string): { events: OpenShiftWatchEvent[]; rest: string } {
  const events: OpenShiftWatchEvent[] = [];
  const parts = buffer.split("\n");
  const rest = parts.pop() ?? "";
  for (const line of parts) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const parsed = JSON.parse(trimmed) as { type?: unknown; object?: unknown };
      if (parsed && typeof parsed.type === "string") events.push({ type: parsed.type, object: parsed.object });
    } catch {
      // skip malformed watch line
    }
  }
  return { events, rest };
}

export function isOpenShiftWatchGone(event: OpenShiftWatchEvent): boolean {
  if (event.type !== "ERROR") return false;
  const object = event.object;
  if (typeof object !== "object" || object === null) return false;
  const record = object as Record<string, unknown>;
  if (record.code === 410) return true;
  return record.reason === "Expired" || record.reason === "Gone";
}

export function appendOpenShiftLogFollow(
  existing: string,
  chunk: string,
  maxLines = OPENSHIFT_LOG_FOLLOW_MAX_LINES,
  maxChars = OPENSHIFT_LOG_FOLLOW_MAX_CHARS,
): string {
  let text = existing + chunk;
  // A log without line feeds (progress redrawn with \r) is one line: it is cut by size too, from the front, marked.
  if (text.length > maxChars) {
    let start = text.length - maxChars + 1;
    const code = text.charCodeAt(start);
    if (code >= 0xdc00 && code <= 0xdfff) start++;
    // Not inside a colour or cursor sequence, which would show as text.
    const esc = text.lastIndexOf("\x1b", start - 1);
    // biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the purpose.
    const sequence = esc >= 0 && start - esc < 32 ? /^\x1b\[[0-?]*[ -/]*[@-~]/.exec(text.slice(esc, esc + 64)) : null;
    if (sequence && esc + sequence[0].length > start) start = esc + sequence[0].length;
    text = `…${text.slice(start)}`;
  }
  const lines = text.split("\n");
  if (lines.length <= maxLines) return text;
  return lines.slice(-maxLines).join("\n");
}

export function shouldFollowOpenShiftLog(resource: OpenShiftResource): boolean {
  if (resource.kind === "Pod") return true;
  return resource.kind === "Build" && resource.status === "running";
}
