import { truncateCells } from "./terminal-text";

/** An address's scheme (`https://`): the first it loses when cut. */
const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//i;

/**
 * A value cut to its room: an address too long goes without its scheme, then keeps its end (the job, the project),
 * anything else its start. The setup's Summary cuts its values the same.
 */
export function cutValue(value: string, width: number): string {
  if (!value.includes("://")) return truncateCells(value, width);
  const shown = value.length > width ? value.replace(SCHEME, "") : value;
  return shown.length > width ? `…${shown.slice(-(width - 1))}` : shown;
}
