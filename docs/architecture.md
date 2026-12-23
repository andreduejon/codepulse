# Architecture

codepulse is a terminal app in Solid and OpenTUI on Bun, built as ports and adapters. Its logic lives in `src/core`,
plain TypeScript that knows nothing of Solid, the terminal, Bun or the outside world. Everything it needs from outside
comes in through ports: interfaces core declares. `src/adapters` implements them, `src/tui` is the terminal front end
on top of core, and the root (`src/main.tsx`, `src/ports.ts`) builds the adapters and hands them to the front end.

```mermaid
flowchart LR
  subgraph Root["Root: src/main.tsx, src/ports.ts"]
    Main["startupProps"]
  end
  subgraph TUI["src/tui: Solid + OpenTUI"]
    Components["components, providers' tabs and dialogs"]
    Hooks["hooks, app controllers"]
    Keys["keyboard dispatcher"]
    State["app state (Solid signals)"]
  end
  subgraph Core["src/core"]
    Services["services: Git data, details, path mode, Dashboard, GitHub, Jenkins, OpenShift, Snyk, Sonar"]
    Commands["commands: graph navigation, highlights"]
    Model["model: Git, graph, provider runs and badges, settings, Dashboard events, app state's rules"]
    Ports["ports: AppPorts (Git, settings, cache store, system, Dashboard, providers' API, cache and token)"]
  end
  subgraph Adapters["src/adapters"]
    Git["git: the Git command line"]
    Http["github, jenkins, openshift, sonar: HTTP clients and caches"]
    Snyk["snyk: the Snyk CLI"]
    Cache["cache: SQLite"]
    Settings["settings: the settings and themes files"]
    System["system: browser, clipboard, environment, storage paths, restart"]
  end
  Main -- builds --> Adapters
  Main -- hands the ports to --> TUI
  Keys --> Hooks --> Commands & Services
  Components --> Hooks
  Hooks --> State
  Services & Commands --> Model
  Services -. through ports .-> Ports
  Adapters -. implement .-> Ports
```

## Layers

| Folder | What | May import |
|--------|------|------------|
| `src/core` | the app's logic and its ports: no Solid, OpenTUI, `node:*` or `bun:*` | core |
| `src/adapters` | what implements the ports | core, adapters |
| `src/tui` | the terminal front end: no `node:*` or `bun:*` | core, tui |
| root: `src/*.ts`, `src/cli` | builds the adapters, starts the front end | everything |

`src/layers.test.ts` resolves every import and fails on one that crosses into a layer its folder may not use. Biome
refuses the same by folder name as the import is written, and refuses Solid, OpenTUI and the runtime in core.

```
src/
  core/        model, services, commands, ports
    git/  ci/  github/  jenkins/  openshift/  snyk/  sonar/  dashboard/  settings/
  adapters/    git/  github/  jenkins/  openshift/  snyk/  sonar/  cache/  settings/  system/  dashboard/  http.ts
  tui/         app/  components/  context/  dashboard/  debug/  graph/  hooks/  keyboard/  providers/  settings/  types/  utils/
  cli/         arguments and help, and `codepulse scan` (scan.ts), which loads no terminal front end
  index.tsx    the entry for source runs: `codepulse scan`, else the Solid preload, then main.tsx
  binary.tsx   the released binary's entry: `codepulse scan`, else main.tsx (the build transforms the JSX and compiles to bytecode)
  main.tsx     startupProps: the ports, the settings, which screen to open
  ports.ts     the terminal app's adapters, in one place
  providers.ts the providers the app runs with: the one list of them
tests/         tests across the layers, and their helpers (the fetch lifecycle contract)
```

Inside the front end the folders keep an order, lowest first. A module imports what runs from its own level or a
lower one. A type it may take from anywhere, but one several levels share sits low, in `types/` (the dialogs, a tab
notice, the detail cursor's ref, the repository's settings). The layers test checks it, and that a provider's code
imports no other provider's, in core, adapters or the front end.

1. Helpers: `types/`, `utils/`, `keyboard/`, `settings/`, `debug/` and the files at the top of `tui/`
2. `graph/`: the graph's rows, lines and viewport
3. `context/`: the app's state, theme, ports and provider registry
4. `hooks/`
5. What the providers have in common: the files at the top of `providers/` (the module contract, colours, graph
   column widths, status counts)
6. `components/` and `dashboard/`: the screens and parts every view uses
7. `providers/shared/`: what several providers' tabs use (the run tree, the detail rows, the status chips)
8. Each provider's terminal module, `providers/<provider>/`
9. `app/`: the root, its controllers and the provider host

## Ports

`AppPorts` (`core/app-ports.ts`) is every port the app runs on. `src/ports.ts` builds the terminal app's, and
`startupProps` hands them to the app, which provides them; nothing is registered for the process. Only a test's
preload and the bench's worker register defaults (`tui/context/ports.ts`), for a component rendered without them. A
hook called while its component sets up takes a port as a parameter; a component below the root reads it from
its context (see the Solid rules in AGENTS.md). The adapters' port objects call their modules' functions when they run,
so a test's `spyOn` on such a function sees the app's calls.

| Port | Declared in | Implemented in | The UI reaches it through |
|------|-------------|----------------|---------------------------|
| `GitPort` | `core/git/port.ts` | `adapters/git/git-cli.ts` | hook parameters, `useGit()` |
| `SettingsPort` | `core/settings/port.ts` | `adapters/settings/settings-file.ts` | hook parameters, `useSettings()` |
| `CacheStorePort` | `core/cache-store.ts` | `adapters/cache/cache-store.ts` | hook parameters, `useCacheStore()` |
| `SystemPort` | `core/system.ts` | `adapters/system/system-port.ts` | hook parameters, `useSystem()` |
| `DashboardReader` | `core/dashboard/load.ts` | `src/ports.ts` over `adapters/dashboard/load.ts`, and `adapters/dashboard/seen.ts` for when the Dashboard was last left and the newest event it showed (`readSeen`, `writeSeen`: one file per repository in the cache folder's `dashboard-seen/`, named by a hash of its real path, replaced whole under a lock that keeps the later of each time, `adapters/file-lock.ts`, which the settings file's writes take too) | the Dashboard controller |
| the providers: their definitions and adapters (`ProviderSet`) | `core/provider-set.ts` | `src/providers.ts` | `state.providers.set`, `useProviderSet()` |
| a provider's adapters (API, cache, token) | `core/<provider>/service.ts` | `adapters/<provider>/adapters.ts` | the provider's module |
| the app's state, for a provider | `core/provider-ports.ts` | `tui/providers/shared/app-port.ts` | the provider's hook |

## Services

Each service is a plain function or class in core with its ports as parameters, tested without Solid; a hook in
`src/tui` adapts it: it runs the effects, makes the service's reads reactive and stops it on cleanup.

| Service | Core | Hook |
|---------|------|------|
| the graph's Git data: load, pages, fetch | `core/git/data-service.ts` | `tui/hooks/use-data-loader.ts` |
| the selected commit's details | `core/git/commit-detail.ts` | `tui/hooks/use-detail-loader.ts` |
| path mode | `core/git/path-filter.ts` | `tui/hooks/use-path-filter.ts` |
| the Dashboard's events: read, merged with what the providers hold, fixed marked | `core/dashboard/load.ts`, `core/dashboard/events.ts` | `tui/dashboard/use-dashboard.ts` |
| a CI run's jobs (GitHub, Jenkins): loading, attempts, when a run is settled | `core/ci/run-jobs.ts`, `core/ci/run-tree.ts` | `tui/providers/shared/use-run-jobs.ts` |
| a provider's fetch lifecycle (when, how often, backoff) | `core/fetch-lifecycle.ts` | `tui/providers/shared/use-provider-fetch-lifecycle.ts` |
| GitHub, Jenkins, OpenShift, Snyk, Sonar | `core/<provider>/service.ts` | `tui/providers/<provider>/use-*.ts` |
| which rows a long list mounts | `core/scroll-window.ts` | `tui/hooks/use-scroll-window.ts` |

A service that holds much keeps it in a store beside it: OpenShift's `core/openshift/store.ts` and Sonar's
`core/sonar/store.ts` hold what was read and work out the badges from it, the service reads and decides when. OpenShift's
live session (the list, then a watch of each kind) is `core/openshift/watch-session.ts`. GitHub's pull requests (read
whole now and then, in between only those updated since) are `core/github/pulls.ts`, read beside its runs.

A tab's rows (which rows it shows, their keys, where the cursor lands) are a plain module beside the tab in `src/tui`,
tested without a screen, as `tui/providers/shared/run-tree-model.ts` is for the run tree: they name what the screen
draws, so they stay with the front end. What they show comes from core: a run's attempts and jobs, an event's state.
Each tree has one (under `tui/providers/`): the run tree's, `github-actions/pulls-model.ts`,
`openshift/resources-model.ts` and `events-tree.ts`, `snyk/vulnerabilities-model.ts` and `deps-tree.ts`,
`sonar/issues-model.ts` and `quality-gate-model.ts`, and the cache screen has `tui/components/cache-screen-model.ts`.
The Menu builds its tabs' rows the same way (`tui/hooks/menu-repository-items.ts`, `menu-branch-items.ts`,
`menu-provider-items.ts`), and how wide the graph and its columns may be is `tui/graph/column-budget.ts`.

## Providers

A provider is its own files, one folder per layer, joined by its id:

| Layer | Folder | What it holds |
|-------|--------|---------------|
| core | `core/<provider>/` | `definition.ts`: its id (`id.ts`), settings key, names and tabs, its messages (`banner.ts`), its settings (defaults, how the file's section is read and checked, what a backfill writes), the Dashboard events it stored (`events.ts`) and its copies as JSON with the prompt each carries by default (`copies.ts`); its service and model |
| adapters | `adapters/<provider>/` | `adapters.ts`: its API, cache (named by its id) and token |
| terminal | `tui/providers/<provider>/` | `module.ts`: `start` (the provider itself, with its settings and adapters), its colors, Menu rows (`menu-items.ts`), help (`help.ts`), detail tabs, graph columns (and their line in a commit node's tooltip, `overview`), legend (`legend.ts`), the tools it needs on this machine (`requirements`, each checked through its own adapters, as Snyk's `core/snyk/requirements.ts` and `adapters/snyk/requirements.ts`), what it does on its own (a background error, a tab notice, a dialog, `onReload`) and what its rows' lists read from its server (`lookups`, below) |

`src/providers.ts` lists them once: each provider's module (which carries its definition) and its adapters' factory,
which the compiler checks fit together. The ports build a provider set from the list (`AppPorts.providers`: the
definitions, in order, and each one's adapters, handed back only for the definition they were built for), and startup
registers the modules. The set refuses a provider whose id, settings key, tabs or copies' ids collide with another's
or the app's own (`git`, `dashboard`, Git's tabs), and the host (`modulesFor` in `tui/providers/module.ts`) one without exactly one
module for its own definition, rendering each of its tabs and no other.

Everything else reads them: the settings model reads, writes and backfills each section through its definition (a
field is removed only when the Menu clears it, and a provider's rows write only what they changed); the views, their
order and names come from the set; the provider host (`tui/app/providers.ts`) starts the modules and is the rest of
the app's one way to them (refresh, start over, the events they hold, their detail tabs, graph columns and messages);
the Menu, the graph, the detail view, the Dashboard,
`:hide`/`:show` and Help ask the modules. Outside a provider's folders only the themes name the built-in providers:
their badge colors are theme keys (`tui/context/theme.ts`, its definitions and the theme dialog's labels). A new
provider adds no key: it picks its colors from the theme's others, and a color it leaves out is the accent (the
badge) or the background (its text). A custom theme made before a built-in provider's colors gets the same: its pair
comes from the theme's accent and background.

A provider needs only what it uses: a graph column, a background error or a dialog of its own is optional, and a
provider without columns shows a CI provider's counts and last run. `src/providers.test.tsx` adds one written only in
the test, through `startupProps` and through the app, and checks the view cycle, the command bar, its detail tab with
its own settings, `:reload`, the Dashboard and `:hide`/`:show`, the cache screen (its data counted, evicting it starts
it over), its writes reaching the app's cache registry and not the process's, its Menu section turning it off (also
while its view is open) and saving that, its settings read back through its own rules, and the app stopping it.

## Runtime dependencies

The layers test checks imports. What the code reaches while it runs, without an import:

- **Registered defaults.** A component without a context reads the ports and modules a test's preload registered
  (`tests/isolate-home.ts`, through `tui/context/ports.ts` and `tui/context/provider-modules.ts`; the bench's worker
  registers them too), for a component rendered on its own. The app registers none: startupProps hands it its own,
  which it provides.
  `src/providers.test.tsx` checks an app never reads the registered ones while it goes through the views, the Menu,
  the cache screen and Debug, with a provider written in the test (the built-in ones are off there).
- **Process-wide objects.** The debug log (below), the cache registry's default, and small caches (dates, colors).
- **The runtime.** Core uses the clock and timers every JavaScript runtime has: the fetch lifecycle and the commit
  details take timers as a port, Snyk's scan queue, OpenShift's watch session and `core/abort.ts` use the global ones. The terminal front end
  imports no runtime module: it uses Bun only for text width (`tui/utils/terminal-text.ts`) and reads the platform
  only to compare repository paths (`tui/utils/group-repos.ts`, over `core/paths.ts`). The layers test refuses `Bun`
  and `process` anywhere else in the front end.
- **Strings that must agree.** A provider's id (`core/<provider>/id.ts`) names its view, its cache rows and its events'
  source; its settings key is its section in the settings file and its `:hide` name. Each comes from its definition.
- **Known messages.** A message shows as it is, without a fallback, when it is one a `banners()` group made
  (`core/banner.ts`): a process-wide list each group joins when it loads. A provider's definition carries its group,
  so it loads with the provider (`tests/banner-registration.test.ts` checks it in a fresh process).
- **Shared files.** The providers share one SQLite cache and one settings file; Git runs as a process on `PATH`.
- **Copy prompts.** Each copy as JSON (`copies` on a definition) carries the prompt Menu → Prompts sets under its id
  (`core/copy-prompts.ts`): the settings port reads them (`copyPrompts`) and writes one change at a time
  (`writeCopyPrompts`), and the app keeps them in its state, so a copy reads them there, not from the file.
- **Screens that close.** OpenTUI refuses an element used by another renderer than the one that drew it: a timer or
  retry that touches the screen is cancelled when its screen closes (`useScrollSchedule` in `tui/utils/scroll.ts`).

## State and commands

The app's state is Solid signals in `tui/context/state.ts`: the repository, the graph, the cursor, the providers'
status and badges, and one detail slot each for the graph and the Dashboard. Its shape and rules are a port in core
(`core/app-state.ts`): which highlight wins, which commits a search matches, how far a cursor moves. What the app does
is core commands over that port: moving through the graph (`core/navigation.ts`) and turning highlights on and off
(`core/highlights.ts`). Core knows no terminal words: no characters, colors or column widths. It lays the graph out in
lanes and connectors (`core/git`) and sorts a status into passed, failed or running (`core/status.ts`); the terminal
draws them as box-drawing characters and ✓ ✗ ● (`tui/graph`, `tui/utils/status-icon.ts`) and sizes the columns. Focus, dialogs, the command bar and its `:` commands
(`tui/app/app-commands.ts`), and which step Esc takes back (`tui/keyboard/cascade.ts`) are the terminal's: its keys and
commands call the core commands and the services.

A text row's ▾ list, in the guided setup and the Menu alike, offers what the other repositories have for it (the
setup's `suggest`, shown by `labels`) and what its server has (the module's `lookups`). Each is keyed by the row's
label, and `src/tui/setting-explanations.test.ts` checks each label is a row the step shows. A lookup is core: it
builds a `SuggestionLookup` (`core/settings/suggestions.ts`), mostly through `tokenLookup` (`core/settings/lookup.ts`),
which reads the token and turns any failure into the list's line, over the provider's adapters (Jenkins' `listJobs`,
Sonar's `searchProjects` and `keyFiles`, OpenShift's `listProjects`). `tui/settings/provider-suggestions.ts` gives it
the repository and, read only when it asks, the other repositories' settings; `useFieldList` (`tui/hooks/use-lookup.ts`)
asks it as the list first opens.

The app's root (`tui/app/app-content.tsx`) builds the state and the controllers and provides the contexts;
`tui/app/layout.tsx` draws the screens from them.

## Process-wide objects

The cache registry (`ProviderCacheRegistry`, `adapters/cache/registry.ts`) holds the open cache databases, one
per folder, and what belongs to each: the writes an eviction drops, the cache screen's pause, the listeners told about
a write. `terminalPorts({ cacheRoot, registry })` builds the providers' caches, the cache screen and the Dashboard on
one folder and one registry; the terminal app uses the process's (`providerCacheRegistry`). `src/ports.test.ts` checks
that ports built on a registry of their own write, evict and read through it alone.

What the servers answered the lists (`ProviderSet.lookups`, a `LookupCache` from `core/settings/lookup.ts`) is the
app's, not the process's: each provider set has its own, kept by each lookup's key until Reload clears it, a failure
asked again. What several lookups rank each their own way (Jenkins' jobs, for each repository) is kept there too, by
the server and the login (`LookupContext.keep`).

The debug log (`debugLog`, `core/debug-events.ts`) is the process's: the adapters and services write to it directly,
so two apps in one process share it.

A few more are the process's, each kept small:

- The token store (`terminalTokens`, `adapters/system/token.ts`): a token command (a password manager that asks) runs
  once for every provider and repository that names it. A token it gave is kept until a server refuses it; a command
  that gave none runs again on Reload, Retry or opening a server's list. One answer per command the settings name.
- The relative dates (`dateFormatCache`, `tui/utils/date.ts`): a date reads the same in any app; at most 1,000, the
  oldest half dropped when full.
- OpenShift's namespaces read by label (`labelledBuildNamespaces`, `adapters/openshift/api.ts`): only those read in
  the last 10 minutes, after which each is read in full again anyway.
- The pull requests whose commits were fetched (`fetchedPulls`, `tui/providers/github-actions/detail-entry.tsx`):
  the newest 500; an older one is only fetched once more.
- Each repository's Git folders (`folders`, `adapters/git/repo-watch.ts`) and its identity in the cache
  (`identities`, `adapters/cache/registry.ts`): the last `RECENT_APPS` repositories'; an older one's are read again.
- The Git commands running (`runningGroups`, `adapters/git/repo-git.ts`), as process groups: what is still running
  when the process exits without stopping it (a fatal error) is stopped, outside Windows. Quitting doesn't rely on it:
  the Git data service's `dispose` aborts a fetch (`core/git/data-service.ts`), as another repository does, and a
  fast-forward finishes first. A disposed provider's `FetchLifecycle` starts nothing again (`core/fetch-lifecycle.ts`):
  a refresh that returns after the quit arms no timer that would keep the process alive.
