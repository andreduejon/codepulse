/** GitHub's copies as JSON and the prompt each carries by default (Menu → Prompts changes it). */
import type { CopyCommand } from "../copy-prompts";

/** The Actions tab's `Copy run as JSON`. */
export const GITHUB_RUN_COPY: CopyCommand = {
  id: "github.run",
  label: "Copy run as JSON",
  prompt:
    "This is a GitHub Actions run from codepulse, with its jobs, the first error and the end of each failed step. " +
    "Find the cause of the failure, say whether it looks flaky or caused by the change, and propose the smallest fix.",
};
