/**
 * A memo's `equals` for a list built again on every read: the same items, compared one by one with `same`, keep the
 * previous list, so a `<For>` over it keeps its rows mounted instead of building each again (a footer's hints, a tab
 * bar's tabs on every j/k).
 */
export function sameList<T>(same: (a: T, b: T) => boolean): (a: readonly T[], b: readonly T[]) => boolean {
  return (a, b) => a === b || (a.length === b.length && a.every((item, at) => same(item, b[at])));
}
