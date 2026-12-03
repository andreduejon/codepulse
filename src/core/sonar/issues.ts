/** What the Issues tab says about issues it didn't read. */

/** The issues past the ones read (Sonar's largest page): they are on the server. */
export const SONAR_ISSUE_LIMIT_NOTE = (projectName: string, more: number) =>
  `${projectName}: ${more} more ${more === 1 ? "issue" : "issues"} on the server. Press o on the project to see them there.`;
