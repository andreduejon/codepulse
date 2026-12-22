import { JENKINS_BANNER } from "../../core/jenkins/banner";
import type { ListedJenkinsJob } from "../../core/jenkins/job-list";
import { fetchJson, JENKINS_HTTP_POLICY, normalizeJenkinsJobUrl, onOrigin, safeDecode, treeApiSuffix } from "./api";

interface JenkinsListedJobApi {
  _class?: string;
  name?: string;
  url?: string;
  lastBuild?: { actions?: { remoteUrls?: unknown }[] } | null;
  jobs?: JenkinsListedJobApi[];
}

/**
 * A job's fields in the setup's list, and its children's this many levels down (folders, a multibranch's branches):
 * with `builds`, the remotes its last build read.
 */
const listTree = (depth: number, builds: boolean): string =>
  `_class,name,url${builds ? ",lastBuild[actions[remoteUrls]]" : ""}${depth > 0 ? `,jobs[${listTree(depth - 1, builds)}]` : ""}`;
/** The levels read under the server's own jobs: folders four deep, a multibranch job in the last, its branches. */
const LIST_DEPTH = 5;

const remotesOf = (job: JenkinsListedJobApi): string[] =>
  (job.lastBuild?.actions ?? []).flatMap(action =>
    Array.isArray(action?.remoteUrls) ? action.remoteUrls.filter((url): url is string => typeof url === "string") : [],
  );

const timedOut = (error: unknown) => error instanceof Error && error.message === JENKINS_BANNER.timeout;

/**
 * Every job on the server, for the setup's list, in one request: its folders opened (not listed, nor one deeper than the
 * request reads), a multibranch job listed once with the remotes its branches last read. Each address on the server's
 * own origin: one that isn't an address is left out. A server too large to read every job's last build in time is asked
 * again for its jobs' names alone: they are listed without remotes.
 */
export async function listJenkinsJobs(
  server: string,
  username: string | undefined,
  token: string,
  signal?: AbortSignal,
): Promise<ListedJenkinsJob[]> {
  const base = normalizeJenkinsJobUrl(server);
  const ask = (builds: boolean) =>
    fetchJson<{ jobs?: JenkinsListedJobApi[] }>(
      `${base}/${treeApiSuffix(`jobs[${listTree(LIST_DEPTH, builds)}]`)}`,
      username,
      token,
      signal,
      // Asked once: timing out again would only double the wait before the names.
      builds ? { ...JENKINS_HTTP_POLICY, attempts: 1 } : JENKINS_HTTP_POLICY,
    );
  const body = await ask(true).catch((error: unknown) => {
    if (timedOut(error)) return ask(false);
    throw error;
  });
  const listed: ListedJenkinsJob[] = [];
  const walk = (jobs: readonly JenkinsListedJobApi[], parents: readonly string[]) => {
    for (const job of jobs) {
      if (!job.name || !job.url) continue;
      const path = [...parents, safeDecode(job.name)];
      const multibranch = /MultiBranchProject/.test(job._class ?? "");
      if (job.jobs && !multibranch) walk(job.jobs, path);
      else if (multibranch || !/Folder$/.test(job._class ?? "")) {
        let url: string;
        try {
          url = normalizeJenkinsJobUrl(onOrigin(job.url, base));
        } catch {
          continue;
        }
        listed.push({
          url,
          path: path.join("/"),
          remotes: [...new Set([...remotesOf(job), ...(job.jobs ?? []).flatMap(remotesOf)])],
        });
      }
    }
  };
  walk(body.jobs ?? [], []);
  return listed;
}
