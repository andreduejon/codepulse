/**
 * The artifacts a copied run lists (`Copy run as JSON`, `Copy build as JSON`): their links, failure evidence first,
 * at most 50. The links stay behind the provider's login: the copy holds no credentials.
 */

/** The most artifacts a copy lists. `total` says how many there are. */
export const ARTIFACTS_LISTED = 50;
export const ARTIFACTS_UNREADABLE = "The artifacts could not be read.";

/**
 * What a test runner keeps of a failure, as Playwright names it: its error context, the screenshots it compared, the
 * screenshot, trace and video of the failed test.
 */
const EVIDENCE =
  /(^|[/\\])(error-context\.md|test-failed-\d+\.png|trace\.zip|video\.webm)$|-(actual|expected|diff)\.png$/i;

/** Whether a file (or an artifact's name) looks like a failed test's evidence. */
export const isFailureEvidence = (name: string): boolean => EVIDENCE.test(name);

/** The artifacts to list: failure evidence first, each group in the provider's order, at most `ARTIFACTS_LISTED`. */
export function listedArtifacts<T>(items: readonly T[], name: (item: T) => string): T[] {
  const evidence = items.filter(item => isFailureEvidence(name(item)));
  const rest = items.filter(item => !isFailureEvidence(name(item)));
  return [...evidence, ...rest].slice(0, ARTIFACTS_LISTED);
}
