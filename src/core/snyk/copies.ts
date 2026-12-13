/** Snyk's copies as JSON and the prompt each carries by default (Menu → Prompts changes it). */
import type { CopyCommand } from "../copy-prompts";

/** The Snyk tab's `Copy scan as JSON`. */
export const SNYK_SCAN_COPY: CopyCommand = {
  id: "snyk.scan",
  label: "Copy scan as JSON",
  prompt:
    "This is a Snyk scan of one commit or of the working tree, from codepulse. For each vulnerability, say whether " +
    "this project is likely to reach it, and give the safest upgrade or fix, the most severe first. Mark what can " +
    "wait.",
};

/** The Dependencies tab's `Copy dependencies as JSON`. */
export const SNYK_DEPENDENCIES_COPY: CopyCommand = {
  id: "snyk.dependencies",
  label: "Copy dependencies as JSON",
  prompt:
    "These are the dependencies of one commit or of the working tree, from a Snyk scan in codepulse. Name the ones " +
    "that are outdated, unmaintained or vulnerable, and give an order to upgrade them in with the least risk.",
};
