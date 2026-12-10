import { useContext } from "solid-js";
import { AppStateContext } from "../context/state";
import type { RefOpens } from "../providers/module";
import { opensHint } from "../utils/tab-utils";

export function useOpensHint(): (opens: RefOpens | undefined) => string | undefined {
  const app = useContext(AppStateContext);
  return opens => (opens && app ? opensHint(app.state.providers.set, opens) : undefined);
}
