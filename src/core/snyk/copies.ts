/** Snyk's copies as JSON and the prompt each carries by default (Menu → Prompts changes it). */
import type { CopyCommand } from "../copy-prompts";
import { UNCOMMITTED_HASH } from "../git/types";

/**
 * What a copy says it scanned: the commit, or the working tree (its scan's hash is a stand-in no commit has, which an
 * agent would look for in vain).
 */
export const scannedAs = (sha: string): { commit: string | null; workingTree?: true } =>
  sha === UNCOMMITTED_HASH ? { commit: null, workingTree: true } : { commit: sha };

/** The Snyk tab's `Copy scan as JSON`. */
export const SNYK_SCAN_COPY: CopyCommand = {
  id: "snyk.scan",
  label: "Copy scan as JSON",
  prompt:
    "This is a Snyk scan of one commit or of the working tree, from codepulse. Check in the repository at that " +
    "commit, or in the working tree, whether the project reaches each vulnerable package's code. Answer briefly, the " +
    "most severe first: each vulnerability, whether it is likely reachable or unknown, and the safest upgrade or " +
    "fix. Mark what can wait. Change no files until asked.",
};

/** The Dependencies tab's `Copy dependencies as JSON`. */
export const SNYK_DEPENDENCIES_COPY: CopyCommand = {
  id: "snyk.dependencies",
  label: "Copy dependencies as JSON",
  prompt:
    "These are the dependencies of one commit or of the working tree, from a Snyk scan in codepulse. Answer briefly: " +
    "the vulnerable ones, any that are outdated or unmaintained (say how you know), and an order to upgrade them in, " +
    "the least risky first, judged by how the repository uses each. Change no files until asked.",
};
