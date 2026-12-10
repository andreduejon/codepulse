/**
 * Stops with `message` when `condition` is false: for what can't happen while the data is whole (a node its graph
 * names but lacks), so the code after it can count on it. Core and the front end use it without the runtime's assert.
 */
export function invariant(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
