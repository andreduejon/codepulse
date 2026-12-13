/** Jenkins' copies as JSON and the prompt each carries by default (Menu → Prompts changes it). */
import type { CopyCommand } from "../copy-prompts";

/** The Builds tab's `Copy build as JSON`. */
export const JENKINS_BUILD_COPY: CopyCommand = {
  id: "jenkins.build",
  label: "Copy build as JSON",
  prompt:
    "This is a Jenkins build from codepulse, with its stages, the first error and the end of the failed step. " +
    "Find the cause of the failure, say whether it looks flaky or caused by the change, and propose the smallest fix.",
};
