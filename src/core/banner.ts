import { addDebugEvent, type DebugEventSource, redactDebugValue } from "./debug-events";

const KNOWN_BANNERS = new Set<string>();

export function banners<T extends Record<string, string | ((...args: never[]) => string)>>(group: T): T {
  for (const value of Object.values(group)) if (typeof value === "string") KNOWN_BANNERS.add(value);
  return group;
}

export const BANNER = {
  git: banners({
    logFailed: "Git log failed.",
    fetchFailed: "Git fetch failed.",
    fetchTimedOut: "Git fetch timed out.",
    unreachable: "Git remote unreachable.",
    authFailed: "Git authentication failed.",
    detailFailed: "Git detail failed.",
    statusFailed: "Git status failed.",
  } as const),
} as const;

export function isBanner(message: string): boolean {
  return KNOWN_BANNERS.has(message);
}

export function debugError(source: DebugEventSource, detail: unknown): void {
  const message = redactDebugValue(detail instanceof Error ? detail.message : String(detail)).trim();
  if (!message) return;
  addDebugEvent({ source, message, status: "error" });
}

export function bannerOrFallback(err: unknown, fallback: string, source: DebugEventSource): string {
  const message = err instanceof Error ? err.message : String(err);
  if (isBanner(message)) return message;
  debugError(source, message);
  return looksLikeGitDump(message) ? classifyGitFailure(message, fallback) : fallback;
}

export function classifyGitFailure(detail: string, fallback: string = BANNER.git.fetchFailed): string {
  const text = detail.toLowerCase();
  if (/\btimeout\b|timed out|time out/.test(text)) return BANNER.git.fetchTimedOut;
  if (/authentication failed|permission denied|could not read username|invalid user/.test(text)) {
    return BANNER.git.authFailed;
  }
  if (
    /unable to access|could not resolve host|failed to connect|connection refused|network is unreachable/.test(text)
  ) {
    return BANNER.git.unreachable;
  }
  return fallback;
}

export function displayBanner(message: string, fallback: string): string {
  if (isBanner(message)) return message;
  if (looksLikeGitDump(message)) return classifyGitFailure(message);
  if (message.includes("\n") || message.length > 72) return fallback;
  return message;
}

function looksLikeGitDump(message: string): boolean {
  return /fatal:|unable to access|failed to connect|could not resolve host/i.test(message);
}

export interface BannerParts {
  title: string;
  detail: string[];
}

export function bannerParts(source: string, message: string): BannerParts {
  const [first = "", ...lines] = message.split("\n");
  const [headline = "", ...sentences] = first.trim().split(/(?<=[.!?])\s+(?=[A-Z0-9])/);
  const detail = [sentences.join(" "), ...lines].filter(line => line.trim().length > 0);
  return { title: withoutSource(headline.replace(/\.$/, ""), source), detail };
}

function withoutSource(headline: string, source: string): string {
  const names = new Set([source, source.split(" ")[0]]);
  for (const name of [...names].sort((a, b) => b.length - a.length)) {
    if (!name || headline.slice(0, name.length).toLowerCase() !== name.toLowerCase()) continue;
    const rest = /^\s+(?:is\s+)?(\S.*)$/.exec(headline.slice(name.length))?.[1];
    if (rest) return rest[0].toUpperCase() + rest.slice(1);
  }
  return headline;
}
