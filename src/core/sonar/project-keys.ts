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
/** New project's line when neither the files nor the server name a project. */
const NO_SONAR_KEY = (name: string) => `No project key in the files, no project named ${name} on Sonar.`;

/**
 * `sonar.projectKey=shop` on a line of its own, `<sonar.projectKey>shop</sonar.projectKey>`, `property("sonar.projectKey",
 * "shop")`, `-Dsonar.projectKey=shop`, and a pipeline step's `projectKey: 'shop'` (quoted: unquoted, it is a variable).
 */
const KEY = new RegExp(
  [
    /^[ \t]*sonar\.projectKey[ \t]*[=:][ \t]*([^\s"'<>,;)]+)/.source,
    /<sonar\.projectKey>[ \t]*([^\s<]+)[ \t]*<\/sonar\.projectKey>/.source,
    /property[ \t]*\(?[ \t]*["']sonar\.projectKey["'][ \t]*,[ \t]*["']([^"'\s]+)["']/.source,
    /-Dsonar\.projectKey=["']?([^\s"'<>,;)]+)/.source,
    /\bprojectKey[ \t]*[:=][ \t]*["']([^"'\s]+)["']/.source,
  ].join("|"),
  "gm",
);
/** What a file says is left out, by its kind: a line commented out in the properties, an XML comment in Maven's. */
const PROPERTY_COMMENTS = /^[ \t]*[#!].*$/gm;
const XML_COMMENTS = /<!--[\s\S]*?-->/g;
/**
 * In Gradle's and the pipeline's: a block comment (not a glob's `/*`: it starts a line or follows a space or a
 * bracket), a line commented out (`//`, `*`, a shell step's `#`), and what follows `//` after a space (an address's
 * `https://` has none).
 */
const SCRIPT_COMMENTS = /(?<![^\s;{}(),])\/\*[\s\S]*?\*\/|^[ \t]*(?:\/\/|\*|#).*$|[ \t]\/\/.*$/gm;
const commentsIn = (name: string) =>
  name.endsWith(".properties") ? PROPERTY_COMMENTS : name.endsWith(".xml") ? XML_COMMENTS : SCRIPT_COMMENTS;
/** A properties value's escapes, as Java reads them: `demo\:shop` is `demo:shop`. */
const unescapeProperty = (value: string) =>
  value.replace(/\\(?:u([0-9a-fA-F]{4})|(.))/g, (_, hex: string | undefined, char: string) =>
    hex ? String.fromCharCode(Number.parseInt(hex, 16)) : ({ t: "\t", n: "\n", r: "\r", f: "\f" }[char] ?? char),
  );

/** The project keys written literally in the files, each once, the files' order: one set from a variable is left out. */
export function sonarKeysIn(files: readonly { name: string; text: string }[]): Suggestion[] {
  const found = new Map<string, string>();
  for (const file of files)
    for (const match of file.text.replace(commentsIn(file.name), "").matchAll(KEY)) {
      const written = match.slice(1).find(Boolean) ?? "";
      const key = file.name.endsWith(".properties") ? unescapeProperty(written) : written;
      if (key && !/[$@{%]/.test(key) && !found.has(key)) found.set(key, file.name);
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
          empty: NO_SONAR_KEY(name),
          tokens: adapters.token,
          settings,
          key: [server, repo.path, name],
          ask: async (token, signal) =>
            (await adapters.api.searchProjects(server, token, name, signal)).map(project => ({
              value: project.key,
              group: ON_THE_SERVER,
              about: `${project.name} on Sonar.`,
            })),
        })
      : undefined;
  return {
    key: search?.key ?? ["Sonar", repo.path].join("\n"),
    source: "Sonar",
    empty: search ? NO_SONAR_KEY(name) : "No project key in this repository's files.",
    load: async signal => {
      const own = sonarKeysIn(adapters.keyFiles(repo.path));
      const found = (await search?.load(signal)) ?? { suggestions: [] };
      const written = new Set(own.map(key => key.value));
      return { ...found, suggestions: [...own, ...found.suggestions.filter(key => !written.has(key.value))] };
    },
  };
}
