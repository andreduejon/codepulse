# codepulse

A terminal git graph visualizer that is read-only by default. Navigate your
repository history, inspect commits, view diffs with blame, and browse
branches — all from the terminal.

Built with [Bun](https://bun.sh), [SolidJS](https://solidjs.com), and [@opentui/solid](https://github.com/anomalyco/opentui).

## Vision

`codepulse` is a git-first, read-only-by-default codebase dashboard. Git history
is the primary navigation surface, with optional CI/CD, runtime, and vulnerability
signals from GitHub Actions, Jenkins, OpenShift, Snyk and SonarQube layered onto the
same commit and branch context.

## Prerequisites

- Git 2.17 or newer, available on path.
- An interactive terminal with at least **80 columns and 20 rows** (90 and 30 for the whole layout), true color,
  mouse input and Unicode box drawing.

| Operating system | Architectures | Terminal |
|------------------|---------------|----------|
| macOS | x64, ARM64 | Terminal emulator |
| Linux (glibc) | x64, ARM64 | Terminal emulator |
| Windows 11 | x64, ARM64 | Windows Terminal |

Release binaries are standalone. Bun and Node.js are not required.

## Install

Installer commands require `curl` and `sh` on macOS/Linux, or `curl` and
PowerShell on Windows. Manual release archives are also available.

### macOS / Linux

```sh
curl -fsSL https://github.com/andreduejon/codepulse/releases/latest/download/install.sh | sh
```

The installer downloads the binary for your platform, verifies its SHA-256
checksum, and installs `codepulse` to `~/.local/bin`.

### Windows

Download the installer in PowerShell, then run it after the download succeeds:

```powershell
curl.exe -fsSL https://github.com/andreduejon/codepulse/releases/latest/download/install.ps1 -o "$env:TEMP/codepulse-install.ps1"
& "$env:TEMP/codepulse-install.ps1"
```

The installer detects native x64/ARM64 architecture, verifies SHA-256, and installs
to `%LOCALAPPDATA%\codepulse\bin`. It adds that folder to your user PATH and
current PowerShell session, so `codepulse` works immediately. Restart other open
terminals to pick up the change.
If local policy blocks scripts, use the release ZIP rather than weakening policy.

## Usage

```sh
codepulse [path]
```

If no path is given, the current directory is used. `codepulse scan [path] --snyk` scans the Snyk branch tips without a
scan into the cache, without opening codepulse, and `--all` those of every repository you use Snyk in: for cron, `launchd`
or Task Scheduler (see the [usage guide](docs/usage.md#scans-without-opening-codepulse)).

Navigate commits with `↑`/`↓` or `j`/`k`, inspect details with `→` (or `enter`
in narrow terminals, where details open as a dialog), and press `?` for help. Drag over text to copy it: a commit's subject, its details, a provider's rows, a log. Use `codepulse --help` for CLI help or `--version` for the version.

A repository Codepulse doesn't know yet opens in a guided setup, a step at a
time, with a Summary before anything is saved. Settings are saved per
repository. Remote fetching is manual by default.
See the [usage guide](docs/usage.md) for shortcuts, commands, configuration,
and refresh behavior.

## Providers

Provider integrations are disabled by default and configured per repository from
the Providers menu (`:providers`) or the guided setup (`:setup`). A token comes
from an environment variable or from a command that prints it (`gh auth token`),
and is never stored in configuration. See
[common provider behavior](docs/providers/README.md) for refresh, cache, and
diagnostic conventions.

- **GitHub Actions** — workflow runs, jobs, and logs matched to graph commits.
  See [GitHub Actions provider](docs/providers/github-actions.md).
- **Jenkins** — configured job builds, pipeline stages, and console logs,
  including limited multibranch discovery. See
  [Jenkins provider](docs/providers/jenkins.md).
- **OpenShift** — commit-matched Builds and live workload health for configured
  namespaces. See [OpenShift provider](docs/providers/openshift.md).
- **Snyk** — commit-scoped vulnerability snapshots with severity counts, finding
  details, and a dependency browser for Bun, npm, pnpm, Yarn, and Maven projects
  that marks overridden and `<dependencyManagement>`-pinned packages.
  See [Snyk provider](docs/providers/snyk.md).
- **Sonar** — SonarQube Server's analyses matched to graph commits: each one's
  quality gate, ratings and coverage, what changed since the branch's analysis
  before, scans still waiting in Sonar's queue, and a branch's open issues.
  See [Sonar provider](docs/providers/sonar.md).

## Cache

Provider snapshots and logs share a SQLite cache. Use `:cache` to inspect cached
apps, reset inactivity timers, and evict a selected repository's cache.
See the [cache guide](docs/cache.md) for retention and controls.

## Themes

Choose from 12 predefined themes or create custom themes by extending a built-in
palette or defining every color independently. Preview themes live with `:theme`
and save selections per repository.

See the [theme guide](docs/themes.md) for controls, available themes, and custom
configuration examples.

## Development

```sh
bun install
bun run demo    # codepulse on made-up data: no accounts, no network
bun run test
```

The [demo guide](docs/demo.md) covers its options and the headless mode for checking UI changes.
`bun run bench` measures speed and memory on large generated repositories ([bench guide](docs/bench.md)).

## Contributing

Read [AGENTS.md](AGENTS.md) first: its rules (SolidJS, keys, tests that wait) apply to every change. The layers and
what each may import are in [docs/architecture.md](docs/architecture.md). Check a UI change in the demo
([docs/demo.md](docs/demo.md)), and one to loading, rendering or caches with `bun run bench --compare`
([docs/bench.md](docs/bench.md)). Before a pull request, run `bun run test`, `bun run check`, `bun run check:types`
and `bun run demo:golden`.

## Roadmap

Codepulse is working toward `1.0.0` by stabilizing provider behavior,
configuration, cache semantics, and cross-platform distribution. The
[roadmap](ROADMAP.md) has what comes next, the [changelog](CHANGELOG.md) what
each release brought.

## License

[MIT](LICENSE) © andreduejon
