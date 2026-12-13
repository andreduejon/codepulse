/**
 * A copy as JSON with the prompt it carries (Menu → Prompts): read from the settings when it is copied, so a change in
 * the Menu reaches the next copy without anything to keep in step. The open repository's prompts: its own in its
 * scope, else the set for every repository.
 */
import { useContext } from "solid-js";
import { type CopyCommand, withCopyPrompt } from "../../core/copy-prompts";
import { useSettings } from "../context/ports";
import { AppStateContext } from "../context/state";

export function useCopyPrompt(): (copy: CopyCommand, json: string) => string {
  const settings = useSettings();
  // A tab drawn on its own (a test) has no app: the set for every repository.
  const app = useContext(AppStateContext);
  return (copy, json) => withCopyPrompt(json, settings.copyPrompts(app?.state.repoPath() ?? ""), copy);
}
