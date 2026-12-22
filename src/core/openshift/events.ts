/** OpenShift's Dashboard events: what it stored for an app, as the Dashboard shows it. */
import { type DashboardEvent, fact, timeOf, VERBS } from "../dashboard/events";
import { formatDuration } from "../duration";
import { OPENSHIFT_EVENTS_TAB, OPENSHIFT_ID } from "./id";
import { cachedBuildStatus, type OpenShiftCacheEntry } from "./merge";
import { type OpenShiftWarning, warningTarget } from "./warnings";

/** A build's BuildConfig and number, from its name (`shop-api-44`); a name without a number is its own config. */
const buildParts = (name: string): { config: string; number: string | null } => {
  const numbered = /^(.+)-(\d+)$/.exec(name);
  return numbered ? { config: numbered[1] ?? name, number: numbered[2] ?? null } : { config: name, number: null };
};

/** A build's name as its BuildConfig and number (`shop-api-44`: `shop-api #44`); a name without a number as it is. */
export const buildLabel = (name: string): string => {
  const { config, number } = buildParts(name);
  return number === null ? name : `${config} #${number}`;
};

export function openShiftEvents(app: string, entries: readonly OpenShiftCacheEntry[]): DashboardEvent[] {
  const events = new Map<string, DashboardEvent>();
  for (const build of entries.flatMap(entry => entry.builds)) {
    // When it finished; its creation time otherwise.
    const objectStatus = (build.object as { status?: Record<string, unknown> } | undefined)?.status ?? {};
    const text = (key: string) => (typeof objectStatus[key] === "string" ? (objectStatus[key] as string) : null);
    const completed = text("completionTimestamp");
    const time = timeOf(completed) ?? timeOf(build.updatedAt);
    const reason = [text("reason"), text("message")].filter(Boolean).join(": ");
    // A build made again under its name (a new uid) is its own event; a row saved without a uid goes by its commit.
    const id = `${app}:${OPENSHIFT_ID}:${build.namespace}/${build.id}@${build.uid ?? build.commitSha}`;
    if (time === null || events.has(id)) continue;
    const status = cachedBuildStatus(build);
    // The Git ref its BuildConfig builds, when it names one (`develop`, `refs/heads/develop`); else Git finds it.
    const spec = (build.object as { spec?: { source?: { git?: { ref?: unknown } } } } | undefined)?.spec;
    const ref = spec?.source?.git?.ref;
    const branch = typeof ref === "string" ? ref.trim().replace(/^refs\/heads\//, "") : "";
    events.set(id, {
      id,
      app,
      entry: build.id,
      source: OPENSHIFT_ID,
      time,
      status,
      // As a CI run says it: its name, its number, then what it did (`shop-api #44 passed in shop-dev`).
      text: `${buildLabel(build.name)} ${VERBS[status]} in ${build.namespace}`,
      // A build of its BuildConfig in its namespace: a later one on the same branch passing fixes a failure before it.
      subject: `build:${build.namespace}/${buildParts(build.name).config}`,
      label: buildParts(build.name).number === null ? build.name : `#${buildParts(build.name).number}`,
      sha: build.commitSha,
      ...(branch ? { branch } : {}),
      facts: [
        ...fact("Namespace", build.namespace),
        ...fact("Build", build.name),
        ...fact("Reason", status === "fail" ? reason : null),
        ...fact("Duration", formatDuration(build.updatedAt ?? null, completed)),
      ],
    });
  }
  // One warning saved with several commits: its newest copy (latest, then most often), the same commit in any order.
  const copies = new Map<string, { warning: OpenShiftWarning; sha: string }>();
  for (const { sha, warnings = [] } of entries)
    for (const warning of warnings) {
      const id = `${app}:${OPENSHIFT_ID}:warning:${warning.namespace}/${warning.id}`;
      const kept = copies.get(id);
      const order =
        (warning.lastSeen ?? "").localeCompare(kept?.warning.lastSeen ?? "") ||
        warning.count - (kept?.warning.count ?? 0) ||
        (kept?.sha ?? "").localeCompare(sha);
      if (!kept || order > 0) copies.set(id, { warning, sha });
    }
  for (const [id, { warning, sha }] of copies) {
    // When it first happened, so repeating never moves it. Namespaces hold no `:`, so no build's id is like it.
    const time = timeOf(warning.firstSeen) ?? timeOf(warning.lastSeen);
    if (time === null) continue;
    const kind = warning.kind.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
    events.set(id, {
      id,
      app,
      // Its own row in the Events tab: a pod gone or recreated under its name has none of its own in Resources.
      tab: OPENSHIFT_EVENTS_TAB,
      entry: warningTarget(warning),
      source: OPENSHIFT_ID,
      time,
      // Not how something ended: neutral. Its mark is OpenShift's own `!`; a problem all the same.
      status: "unknown",
      warning: true,
      text: [
        warning.reason,
        `${kind} ${warning.name} in ${warning.namespace}`,
        ...(warning.count > 1 ? [`${warning.count} times`] : []),
      ].join(" · "),
      sha,
      facts: [
        ...fact("Namespace", warning.namespace),
        ...fact("Resource", `${warning.kind} ${warning.name}`),
        ...fact("Reason", warning.reason),
        ...fact("Message", warning.message),
        ...fact("Times", String(warning.count)),
        ...fact("Repeated for", warning.count > 1 ? formatDuration(warning.firstSeen, warning.lastSeen) : null),
      ],
    });
  }
  return [...events.values()];
}

/** Whether an event is a saved warning, not a build. */
export const isOpenShiftWarningEvent = (event: DashboardEvent) =>
  event.id.startsWith(`${event.app}:${OPENSHIFT_ID}:warning:`);
