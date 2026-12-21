import { tokenLookup } from "../settings/lookup";
import type { LookupRepo, Suggestion, SuggestionLookup } from "../settings/suggestions";
import type { JenkinsSettings } from "./definition";
import type { JenkinsAdapters } from "./service";

/** A job as Jenkins lists it for the setup: its address, its path of names, and the Git remotes its last build read. */
export interface ListedJenkinsJob {
  url: string;
  /** Its folders and its name: `team/shop/main`. */
  path: string;
  remotes: readonly string[];
}

/** The header of the jobs whose last build checked out this repository: `Built from e-ant-backend`. */
export const builtFromHeader = (name: string) => `Built from ${name}`;
/** The header of the jobs whose path holds the repository's group or name: `Named after e-ant`. */
export const namedAfterHeader = (name: string) => `Named after ${name}`;
export const OTHER_JOBS = "Other jobs";

/** Jenkins' address in a job's (`https://ci.example.com/jenkins/job/a/job/b`): what comes before its first `/job/`. */
export function jenkinsServerOf(jobUrl: string): string | null {
  const url = jobUrl.trim();
  const at = url.indexOf("/job/");
  return at > 0 ? url.slice(0, at) : null;
}

/** A job's folders and name from its address (`https://ci/job/e-ant/job/backend/` is `e-ant/backend`); else the address. */
export function jenkinsJobPath(jobUrl: string): string {
  const server = jenkinsServerOf(jobUrl);
  if (!server) return jobUrl;
  const names = jobUrl
    .trim()
    .slice(server.length)
    .split("/job/")
    .map(name => name.replace(/\/+$/, ""))
    .filter(Boolean);
  try {
    return names.map(decodeURIComponent).join("/");
  } catch {
    return names.join("/");
  }
}

/**
 * A Git remote's address without how it is reached: `git@github.com:org/shop.git`, `ssh://git@github.com:22/org/shop`
 * and `https://user@github.com/org/shop/` are all `github.com/org/shop`.
 */
export function remoteKey(url: string): string {
  return url
    .trim()
    .toLowerCase()
    .replace(/^[a-z+]+:\/\//, "")
    .replace(/^[^@/]+@/, "")
    .replace(/^([^/:]+):(?!\d+\/)/, "$1/")
    .replace(/:\d+\//, "/")
    .replace(/\/+$/, "")
    .replace(/\.git$/, "");
}

/** A name as a job's path is compared with it: lower case, `/`, `-`, `_` and spaces alike (`e/ant` is `e-ant`). */
const comparable = (text: string) =>
  text
    .trim()
    .toLowerCase()
    .replace(/[\s/_-]+/g, "-");

/**
 * The jobs as a field's list offers them: those whose last build checked out this repository's remote under `Built
 * from <name>`, then those whose path has the repository's group or name in it under `Named after <group>` (the name's
 * first). The rest only when none of them matches: a server's hundreds of other jobs would bury them. Each group by
 * path.
 */
export function jenkinsJobSuggestions(jobs: readonly ListedJenkinsJob[], repo: LookupRepo): Suggestion[] {
  const own = repo.remoteUrl.trim() ? remoteKey(repo.remoteUrl) : null;
  const name = comparable(repo.name);
  const group = comparable(repo.group);
  const holds = (job: ListedJenkinsJob, word: string) => !!word && comparable(job.path).includes(word);
  const builds = (job: ListedJenkinsJob) => !!own && job.remotes.some(remote => remoteKey(remote) === own);
  const rank = (job: ListedJenkinsJob) => (builds(job) ? 0 : holds(job, name) ? 1 : holds(job, group) ? 2 : 3);
  const named = namedAfterHeader(repo.group.trim() || repo.name.trim());
  const matching = jobs.filter(job => rank(job) < 3);
  return [...(matching.length > 0 ? matching : jobs)]
    .sort((a, b) => rank(a) - rank(b) || a.path.localeCompare(b.path))
    .map(job => ({
      value: job.url,
      label: job.path,
      group: rank(job) === 0 ? builtFromHeader(repo.name.trim()) : rank(job) === 3 ? OTHER_JOBS : named,
      // The setup's help shows its address above this.
      ...(job.remotes[0] ? { about: `Last built from ${job.remotes[0]}.` } : {}),
    }));
}

/**
 * New job's list from Jenkins: the server of this repository's jobs, else of those the other repositories have
 * (`known`). None without a server, a username or a token.
 */
export function jenkinsJobLookup(
  adapters: Pick<JenkinsAdapters, "api" | "token">,
  settings: JenkinsSettings,
  repo: LookupRepo,
  known: readonly string[],
): SuggestionLookup | undefined {
  const server = [...settings.jobs.map(job => job.url), ...known].map(jenkinsServerOf).find(Boolean);
  const username = settings.username?.trim();
  if (!server || !username) return undefined;
  return tokenLookup({
    source: "Jenkins",
    tokens: adapters.token,
    settings,
    key: [server, username, repo.remoteUrl, repo.group, repo.name],
    ask: async token => jenkinsJobSuggestions(await adapters.api.listJobs(server, username, token), repo),
  });
}
