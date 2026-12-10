export interface ToolCheck {
  found: boolean;
  version: string | null;
  broken?: boolean;
}

export interface Requirement {
  id: string;
  label: string;
  neededFor: string;
  missing: string;
  oneOf?: string;
  check: () => Promise<ToolCheck>;
  locate?: () => Promise<ToolCheck>;
  noun?: string;
}

export const MIN_GIT_VERSION = { major: 2, minor: 17 } as const;

export function gitProblem(versionOutput: string | null): string | null {
  if (versionOutput === null) return "Git is not installed or not on PATH.\nInstall Git, or add it to PATH.";
  const match = /git version ((\d+)\.(\d+)(?:\.\d+)*)/.exec(versionOutput);
  if (!match) return null;
  const [major, minor] = [Number(match[2]), Number(match[3])];
  const { major: needMajor, minor: needMinor } = MIN_GIT_VERSION;
  if (major > needMajor || (major === needMajor && minor >= needMinor)) return null;
  return `codepulse needs Git ${needMajor}.${needMinor} or newer.\nThis machine has Git ${match[1]}.\nUpdate Git, or put a newer one first on PATH.`;
}
