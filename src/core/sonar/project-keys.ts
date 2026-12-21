import { tokenLookup } from "../settings/lookup";
import { type LookupRepo, ON_THE_SERVER, type Suggestion, type SuggestionLookup } from "../settings/suggestions";
import type { SonarSettings } from "./definition";
import type { SonarAdapters } from "./service";
import { isValidSonarUrl } from "./values";

/** The files a Sonar project key is written in: the scanner's, Maven's, Gradle's and the pipeline's. */
export const SONAR_KEY_FILES = [
  "sonar-project.properties",
  "pom.xml",
  "build.gradle",
  "build.gradle.kts",
  "Jenkinsfile",
] as const;

export const IN_THIS_REPOSITORY = "In this repository";

/**
 * `sonar.projectKey=shop`, `<sonar.projectKey>shop</sonar.projectKey>`, `property("sonar.projectKey", "shop")`,
 * `-Dsonar.projectKey=shop`, and a pipeline step's `projectKey: 'shop'`.
 */
const KEY = /(?:sonar\.projectKey["']?\s*[=:,>]\s*|\bprojectKey\s*[:=]\s*)["']?([^\s"'<>,)]+)/g;

/** The project keys written literally in the files, each once, the files' order: one set from a variable is left out. */
export function sonarKeysIn(files: readonly { name: string; text: string }[]): Suggestion[] {
  const found = new Map<string, string>();
  for (const file of files)
    for (const match of file.text.matchAll(KEY)) {
      const key = match[1] ?? "";
      if (key && !key.includes("$") && !found.has(key)) found.set(key, file.name);
    }
  return [...found].map(([value, name]) => ({ value, group: IN_THIS_REPOSITORY, about: `Written in ${name}.` }));
}

/**
 * New project's list: the keys the repository's files write, then the server's projects holding the repository's name
 * (with a server and a token). Without them, the files' keys alone.
 */
export function sonarProjectLookup(
  adapters: Pick<SonarAdapters, "api" | "token" | "keyFiles">,
  settings: SonarSettings,
  repo: LookupRepo,
): SuggestionLookup {
  const server = settings.url.trim();
  const name = repo.name.trim();
  const search =
    isValidSonarUrl(server) && name.length >= 2
      ? tokenLookup({
          source: "Sonar",
          tokens: adapters.token,
          settings,
          key: [server, repo.path, name],
          ask: async token =>
            (await adapters.api.searchProjects(server, token, name)).map(project => ({
              value: project.key,
              group: ON_THE_SERVER,
              about: `${project.name} on Sonar.`,
            })),
        })
      : undefined;
  return {
    key: search?.key ?? ["Sonar", repo.path].join("\n"),
    source: "Sonar",
    load: async () => {
      const own = sonarKeysIn(adapters.keyFiles(repo.path));
      const found = (await search?.load()) ?? { suggestions: [] };
      const written = new Set(own.map(key => key.value));
      return { ...found, suggestions: [...own, ...found.suggestions.filter(key => !written.has(key.value))] };
    },
  };
}
