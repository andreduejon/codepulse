/**
 * A copy as JSON with the prompt it carries (Menu → Prompts): read from the settings when it is copied, so a change in
 * the Menu reaches the next copy without anything to keep in step.
 */
import { type CopyCommand, withCopyPrompt } from "../../core/copy-prompts";
import { useSettings } from "../context/ports";

export function useCopyPrompt(): (copy: CopyCommand, json: string) => string {
  const settings = useSettings();
  return (copy, json) => withCopyPrompt(json, settings.copyPrompts(), copy);
}
