import { readFileSync } from "node:fs";
import { join } from "node:path";
import { SONAR_KEY_FILES } from "../../core/sonar/project-keys";

/** The files of the repository a Sonar project key is written in, those it has. */
export function readSonarKeyFiles(repoPath: string): { name: string; text: string }[] {
  return SONAR_KEY_FILES.flatMap(name => {
    try {
      return [{ name, text: readFileSync(join(repoPath, name), "utf8") }];
    } catch {
      return [];
    }
  });
}
