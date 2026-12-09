/** Minimal runtime guards for validating cached JSON snapshots in core/. */
export type Guard = (value: unknown) => boolean;

export const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
export const str = (v: unknown): v is string => typeof v === "string";
export const num = (v: unknown): v is number => typeof v === "number";
export const bool = (v: unknown): v is boolean => typeof v === "boolean";
export const nullStr: Guard = v => v === null || typeof v === "string";
export const nullNum: Guard = v => v === null || typeof v === "number";
export const opt =
  (guard: Guard): Guard =>
  v =>
    v === undefined || guard(v);
export const nullable =
  (guard: Guard): Guard =>
  v =>
    v === null || guard(v);
export const oneOf = (...values: readonly unknown[]): Guard => {
  const set = new Set(values);
  return v => set.has(v);
};
export const arr =
  (item: Guard): Guard =>
  v =>
    Array.isArray(v) && v.every(item);
export const recordOf =
  (item: Guard): Guard =>
  v =>
    isRecord(v) && Object.values(v).every(item);

export function shape<T>(fields: Record<string, Guard>): (value: unknown) => value is T {
  const entries = Object.entries(fields);
  return (value: unknown): value is T => isRecord(value) && entries.every(([key, guard]) => guard(value[key]));
}
