/**
 * A copy as JSON with the prompt it carries (Menu → Prompts): the open repository's prompts as the app holds them, so a
 * change in the Menu reaches the next copy, even one the settings file couldn't take.
 */
import { useContext } from "solid-js";
import { type CopyCommand, DEFAULT_COPY_PROMPTS, withCopyPrompt } from "../../core/copy-prompts";
import { AppStateContext } from "../context/state";

export function useCopyPrompt(): (copy: CopyCommand, json: string) => string {
  // A tab drawn on its own (a test) has no app: the defaults.
  const app = useContext(AppStateContext);
  return (copy, json) => withCopyPrompt(json, app?.state.copyPrompts() ?? DEFAULT_COPY_PROMPTS, copy);
}
