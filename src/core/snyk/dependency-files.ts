/**
 * Which files decide a repository's dependencies: the manifests and lockfiles of the ecosystems Snyk's
 * `--all-projects` scans. A working tree scan is of these as they were (adapters/snyk/working-tree.ts fingerprints
 * them); when one of them changes, it is old.
 */
const NAMES = new Set([
  "package.json",
  "package-lock.json",
  "npm-shrinkwrap.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  "bun.lock",
  "bun.lockb",
  "pom.xml",
  "build.gradle",
  "build.gradle.kts",
  "settings.gradle",
  "settings.gradle.kts",
  "gradle.lockfile",
  "Pipfile",
  "Pipfile.lock",
  "pyproject.toml",
  "poetry.lock",
  "setup.py",
  "go.mod",
  "go.sum",
  "Gemfile",
  "Gemfile.lock",
  "composer.json",
  "composer.lock",
  "Cargo.toml",
  "Cargo.lock",
  "packages.config",
  "project.assets.json",
  "Podfile",
  "Podfile.lock",
  "Package.swift",
  "Package.resolved",
]);
/** Names that vary: `requirements-dev.txt`, `Service.csproj`. */
const PATTERNS = [/^requirements[\w.-]*\.txt$/, /\.(cs|fs|vb)proj$/];

export function isDependencyFile(path: string): boolean {
  const name = path.slice(path.lastIndexOf("/") + 1);
  return NAMES.has(name) || PATTERNS.some(pattern => pattern.test(name));
}
