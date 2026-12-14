/** Sonar's copies as JSON and the prompt each carries by default (Menu → Prompts changes it). */
import type { CopyCommand } from "../copy-prompts";

/** The Issues tab's `Copy issues as JSON`. */
export const SONAR_ISSUES_COPY: CopyCommand = {
  id: "sonar.issues",
  label: "Copy issues as JSON",
  prompt:
    "These are the Sonar issues of one commit, from codepulse. Check each in the repository at that commit. Answer " +
    "briefly: a table of the likely false positives, each with its reason, then for the others, the most severe " +
    "first, the smallest fix and what it could break. Change no files until asked.",
};

/** The Quality gate tab's `Copy analysis as JSON`. */
export const SONAR_ANALYSIS_COPY: CopyCommand = {
  id: "sonar.analysis",
  label: "Copy analysis as JSON",
  prompt:
    "This is the Sonar analysis of one commit, from codepulse, with its quality gate and measures. Answer briefly: " +
    "each failing condition, the code at that commit that causes it and the smallest change that makes it pass, " +
    "then the measures that got worse since the previous analysis. Change no files until asked.",
};
