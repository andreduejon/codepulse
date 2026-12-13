/** Sonar's copies as JSON and the prompt each carries by default (Menu → Prompts changes it). */
import type { CopyCommand } from "../copy-prompts";

/** The Issues tab's `Copy issues as JSON`. */
export const SONAR_ISSUES_COPY: CopyCommand = {
  id: "sonar.issues",
  label: "Copy issues as JSON",
  prompt:
    "These are the SonarQube issues of one commit, from codepulse. Mark the false positives in a table, each with " +
    "the reason. Then give a fix for each of the others that carries no risk of regression, the most severe first.",
};

/** The Quality gate tab's `Copy analysis as JSON`. */
export const SONAR_ANALYSIS_COPY: CopyCommand = {
  id: "sonar.analysis",
  label: "Copy analysis as JSON",
  prompt:
    "This is the SonarQube analysis of one commit, from codepulse, with its quality gate and measures. Explain each " +
    "failing condition and the smallest change that makes it pass. Then name the measures that got worse since the " +
    "previous analysis.",
};
