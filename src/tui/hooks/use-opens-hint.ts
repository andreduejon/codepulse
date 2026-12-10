import { useContext } from "solid-js";
import { AppStateContext } from "../context/state";
import type { RefOpens } from "../providers/module";
import { opensHint } from "../utils/tab-utils";

/**
 * What a click opens, for the tooltip of what takes it (a badge, a column's counts): `click to open the Info tab`.
 * Nothing without one, or outside the app (a component on its own, in a test).
 */
export function useOpensHint(): (opens: RefOpens | undefined) => string | undefined {
  const app = useContext(AppStateContext);
  return opens => (opens && app ? opensHint(app.state.providers.set, opens) : undefined);
}
