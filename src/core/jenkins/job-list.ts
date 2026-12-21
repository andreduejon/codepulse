import { type KeepAnswer, tokenLookup } from "../settings/lookup";
import type { LookupRepo, Suggestion, SuggestionLookup } from "../settings/suggestions";
import { tokenSourceName } from "../token";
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

const SCHEME = /^[a-z][a-z0-9+.-]*:\/\//;

/**
 * A Git remote's address without how it is reached: `git@github.com:org/shop.git`, `ssh://git@github.com:22/org/shop`
 * and `https://user@github.com/org/shop/` are all `github.com/org/shop`. A number after the host's `:` is a port only
 * in an address with a scheme: `git@host:2598/shop.git` is `host/2598/shop`. Bitbucket's `/scm/` is left out.
 */
export function remoteKey(url: string): string {
  const address = url.trim().toLowerCase();
  const reached = address.replace(SCHEME, "").replace(/^[^@/]+@/, "");
  return (SCHEME.test(address) ? reached.replace(/^([^/:]+):\d+(?=\/)/, "$1") : reached.replace(/^([^/:]+):/, "$1/"))
    .replace(/^([^/]+)\/scm\//, "$1/")
    .replace(/\/+$/, "")
    .replace(/\.git$/, "");
}

/** A remote as a line short of room shows it: `github.com/org/shop`, without how it is reached or who signs in. */
const shownRemote = (url: string) =>
  url
    .trim()
    .replace(SCHEME, "")
    .replace(/^[^@/]+@/, "")
    .replace(/\.git$/, "");

/** A name as a job's path is compared with it: lower case, `/`, `-`, `_` and spaces alike (`e/ant` is `e-ant`). */
const comparable = (text: string) =>
  text
    .trim()
    .toLowerCase()
    .replace(/[\s/_-]+/g, "-");

/**
 * The jobs as a field's list offers them: those whose last build checked out this repository's remote under `Built
 * from <name>`, then those whose path has the repository's name, then its group, as whole words under `Named after
 * <name>` and `Named after <group>`. One last built from another repository is never named after this one's name
 * (`shop-web` for `shop`). The rest under `Other jobs`, shown only once something is typed while any matches: a server's
 * hundreds of other jobs would bury them. Each group by path.
 */
export function jenkinsJobSuggestions(jobs: readonly ListedJenkinsJob[], repo: LookupRepo): Suggestion[] {
  const own = repo.remoteUrl.trim() ? remoteKey(repo.remoteUrl) : null;
  const name = comparable(repo.name);
  const group = comparable(repo.group);
  const headers = [
    builtFromHeader(repo.name.trim()),
    namedAfterHeader(repo.name.trim()),
    namedAfterHeader(repo.group.trim()),
    OTHER_JOBS,
  ];
  // Each job ranked once: a server's thousands of jobs would read their remotes again at every comparison.
  const ranked = jobs.map(job => {
    const keys = job.remotes.map(remoteKey);
    const at = own ? keys.indexOf(own) : -1;
    const path = `-${comparable(job.path)}-`;
    const holds = (word: string) => !!word && path.includes(`-${word}-`);
    const elsewhere = !!own && keys.length > 0 && at < 0;
    // A group named as the repository reads as its name: one built elsewhere isn't named after it either.
    const rank = at >= 0 ? 0 : !elsewhere && holds(name) ? 1 : holds(group) && !(elsewhere && group === name) ? 2 : 3;
    /** The remote it was built from: this repository's, when one of its last build's is. */
    return { job, rank, builtFrom: job.remotes[Math.max(0, at)] };
  });
  const matches = ranked.some(one => one.rank < 3);
  return ranked
    .sort((a, b) => a.rank - b.rank || a.job.path.localeCompare(b.job.path))
    .map(({ job, rank, builtFrom }) => ({
      value: job.url,
      label: job.path,
      group: headers[rank],
      ...(matches && rank === 3 ? { typedOnly: true } : {}),
      // The setup's help shows its address above this.
      ...(builtFrom ? { about: `Last built from ${shownRemote(builtFrom)}.` } : {}),
    }));
}

/** Why New job's list can't ask Jenkins: no job gives its server, and no other repository signs in there alike. */
export const NO_JENKINS_SERVER = "Add a job's address first: its Jenkins is asked then.";

/** The Jenkins of the first job in these that names one. */
const serverIn = (jobs: readonly { url: string }[] | undefined) =>
  (jobs ?? []).map(job => jenkinsServerOf(job.url)).find(Boolean);

/**
 * New job's list from Jenkins: the server of this repository's jobs, else of another repository's (`others`, read only
 * then) signing in with the same username and token, so a token goes only where it is used already. None without a
 * username or a token. The server's jobs are asked once for every repository (`keep`), each ranking them its own way.
 */
export function jenkinsJobLookup(
  adapters: Pick<JenkinsAdapters, "api" | "token">,
  settings: JenkinsSettings,
  repo: LookupRepo,
  others: () => readonly JenkinsSettings[],
  keep: KeepAnswer = (_key, ask) => ask(),
): SuggestionLookup | undefined {
  const username = settings.username?.trim();
  if (!username) return undefined;
  const sameLogin = (other: JenkinsSettings) =>
    other.username?.trim() === username &&
    (other.tokenFrom ?? "variable") === (settings.tokenFrom ?? "variable") &&
    tokenSourceName(other) === tokenSourceName(settings);
  const server =
    serverIn(settings.jobs) ??
    others()
      .filter(sameLogin)
      .map(other => serverIn(other.jobs))
      .find(Boolean);
  const empty = "Jenkins lists no jobs.";
  // Nowhere to ask: the list says so, no token is read.
  if (!server)
    return adapters.token.isSet(settings)
      ? { key: "Jenkins", source: "Jenkins", empty, load: async () => ({ suggestions: [], failed: NO_JENKINS_SERVER }) }
      : undefined;
  return tokenLookup({
    source: "Jenkins",
    empty,
    tokens: adapters.token,
    settings,
    key: [server, username, repo.remoteUrl, repo.group, repo.name],
    ask: async (token, signal) => {
      const login = ["Jenkins jobs", server, username, settings.tokenFrom ?? "variable", tokenSourceName(settings)];
      const jobs = await keep(login.join("\n"), () => adapters.api.listJobs(server, username, token, signal), signal);
      return jenkinsJobSuggestions(jobs, repo);
    },
  });
}
