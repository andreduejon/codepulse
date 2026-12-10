import { createContext, useContext } from "solid-js";
import type { ProviderView } from "../../core/provider-model";
import { useAppState } from "../context/state";
import type { ProviderGraphColumns } from "./module";
import { CI_GRAPH_COLUMNS } from "./shared/ci-columns";

export const GraphColumnsContext = createContext<(view: ProviderView) => ProviderGraphColumns | null>();

const ciColumns = (view: ProviderView) => (view === "git" || view === "dashboard" ? null : CI_GRAPH_COLUMNS);

export function useGraphColumns(): () => ProviderGraphColumns | null {
  const { state } = useAppState();
  const columnsFor = useContext(GraphColumnsContext) ?? ciColumns;
  return () => columnsFor(state.activeProviderView());
}

export const badgeOf = <T>(badges: ReadonlyMap<string, T>, sha: string): T | undefined =>
  badges.get(sha) ?? badges.get(sha.toLowerCase());
