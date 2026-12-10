import type { UIMessage } from "../components/message-box";

export interface FetchError {
  source: string;
  message: string;
}

export const fetchErrorKey = (error: FetchError): string => `${error.source}\n${error.message}`;

const names = (sources: readonly string[]): string =>
  sources.length <= 2 ? sources.join(" and ") : `${sources.slice(0, -1).join(", ")} and ${sources.at(-1)}`;

export function dashboardFetchMessage(errors: readonly FetchError[]): UIMessage | null {
  const [first] = errors;
  if (!first) return null;
  if (errors.length === 1) return { kind: "error", source: first.source, message: first.message };
  return {
    kind: "error",
    title: `Errors from ${names(errors.map(error => error.source))}`,
    message: errors.map(error => error.message).join("\n"),
  };
}
