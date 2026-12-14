/** Snyk's copies as JSON and the prompt each carries by default (Menu → Prompts changes it). */
import type { CopyCommand } from "../copy-prompts";

/** The Snyk tab's `Copy scan as JSON`. */
export const SNYK_SCAN_COPY: CopyCommand = {
  id: "snyk.scan",
  label: "Copy scan as JSON",
  prompt:
    "This is a Snyk scan of one commit or of the working tree, from codepulse. Check in the repository whether the " +
    "project reaches each vulnerable package's code. Answer briefly, the most severe first: each vulnerability, " +
    "whether it is reached, and the safest upgrade or fix. Mark what can wait. Change no files until asked.",
};

/** The Dependencies tab's `Copy dependencies as JSON`. */
export const SNYK_DEPENDENCIES_COPY: CopyCommand = {
  id: "snyk.dependencies",
  label: "Copy dependencies as JSON",
  prompt:
    "These are the dependencies of one commit or of the working tree, from a Snyk scan in codepulse. Answer briefly: " +
    "the vulnerable ones, any you know to be outdated or unmaintained (say when you aren't sure), and an order to " +
    "upgrade them in, the least risky first, judged by how the repository uses each. Change no files until asked.",
};
