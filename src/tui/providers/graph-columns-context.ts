/**
 * The graph's two provider columns for the shown view: the provider's own (OpenShift's Live and Cache, Snyk's
 * severities) or a CI provider's counts and last run. The app provides each started provider's; without it
 * (a component's own test) the graph shows Git's.
 */
import { createContext, useContext } from "solid-js";
import type { ProviderView } from "../../core/provider-model";
import { useAppState } from "../context/state";
import type { ProviderGraphColumns } from "./module";

export const GraphColumnsContext = createContext<(view: ProviderView) => ProviderGraphColumns | null>();

/** The shown view's provider columns; null in Git. */
export function useGraphColumns(): () => ProviderGraphColumns | null {
  const { state } = useAppState();
  const columnsFor = useContext(GraphColumnsContext) ?? (() => null);
  return () => columnsFor(state.activeProviderView());
}

/** Every view's provider columns, by view: a node's tooltip reads each provider's. */
export function useGraphColumnsFor(): (view: ProviderView) => ProviderGraphColumns | null {
  return useContext(GraphColumnsContext) ?? (() => null);
}

/** A commit's badge: by its hash as the graph has it, or in lower case as a provider may key it. */
export const badgeOf = <T>(badges: ReadonlyMap<string, T>, sha: string): T | undefined =>
  badges.get(sha) ?? badges.get(sha.toLowerCase());
