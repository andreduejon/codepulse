import type { Commit } from "./git/types";

export type SearchMode = "substring" | "regex";

export interface ParsedSearch {
  /** Original query string as submitted by the user. */
  raw: string;
  mode: SearchMode;
  substring: string;
  regex: RegExp | null;
}

export function parseSearchQuery(raw: string): ParsedSearch {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { raw, mode: "substring", substring: "", regex: null };
  }

  // Detect /pattern/ syntax — must have at least one char between slashes
  if (trimmed.length >= 3 && trimmed.startsWith("/") && trimmed.endsWith("/")) {
    const pattern = trimmed.slice(1, -1);
    try {
      const regex = new RegExp(pattern, "i");
      return { raw, mode: "regex", substring: "", regex };
    } catch {
      // Invalid regex — fall back to substring
      return { raw, mode: "substring", substring: trimmed.toLowerCase(), regex: null };
    }
  }

  return { raw, mode: "substring", substring: trimmed.toLowerCase(), regex: null };
}

export function matchCommit(commit: Commit, search: ParsedSearch): boolean {
  // Empty query matches everything
  if (search.mode === "substring" && !search.substring) return true;

  const fields = [commit.subject, commit.author, commit.shortHash, ...commit.refs.map(r => r.name)];

  if (search.mode === "regex" && search.regex) {
    return fields.some(f => search.regex?.test(f));
  }

  // Substring mode
  const query = search.substring;
  return fields.some(f => f.toLowerCase().includes(query));
}
