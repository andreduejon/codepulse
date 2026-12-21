# Releasing Codepulse

Releases are created from tags on `main`. Do not create or publish the GitHub
Release manually in the GitHub UI: the Release workflow creates it only after
every binary passes validation.

CI runs on every push and pull request, its jobs side by side: lint, types and the golden screens
(`bun run demo:golden`) once on Linux, and the tests on the six runners
the release builds on: Linux, macOS and Windows, x64 and ARM64 (`ubuntu-latest`, `ubuntu-24.04-arm`, `macos-15`,
`macos-15-intel`, `windows-latest`, `windows-11-arm`), so a test that fails on the slowest runner (Windows ARM64)
fails a pull request, not a release. The installer checks run on the six only when a push or pull request changes
`install.sh`, `install.ps1`, `scripts/test-install.ts` or `ci.yml` (on Windows ARM64 they take 8 minutes). A newer
push to the same branch cancels the older run, except on `main` and `develop`. The Release workflow doesn't run the
tests again: its first job waits until CI passed for the commit (lint and types and all six, `scripts/ci-gate.ts`, by
each job's latest attempt in CI's runs for pushes of the commit: a pull request's run tests a merge, not the commit;
GitHub's rate limits and server errors are waited out), then it checks the installers on all six beside the six-platform
build/sign/smoke/archive matrix.
Manual `workflow_dispatch` runs validate and upload test binaries without
creating or modifying a GitHub Release; publication requires a pushed version tag.

After a minor release (`vX.Y.0`), a bug hunt over the whole app comes before the next features, and one to three
patch releases fix what it finds: [bug-hunt.md](bug-hunt.md).

## Prepare

1. Update `package.json` and `CHANGELOG.md` to the same version. Keep `bun.lock`
   synchronized with dependencies; it does not record the root package version.
2. Update user documentation for changed controls and configuration. Run local
   checks and build the host-platform executable with its embedded-asset smoke test:

   ```sh
   bun install --frozen-lockfile
   bun run check
   bun run check:types
   bun run test
   bun run demo:golden
   CODEPULSE_BUILD_ASSET_SMOKE=1 bun run build
   ```

   `bun run demo:golden` compares the demo's kept screens ([demo.md](demo.md#golden-plays)); a changed screen
   prints its lines and fails. A screen the release changed on purpose is written with `--update` and its diff checked.

   The build replaces only its target directory under `dist/`. On macOS, sign both executables using the
   entitlements and commands in the Release workflow before running them.
   Verify the binary's `--version`, embedded assets, and interactive startup
   using `bun scripts/smoke-binary.ts <binary> <repository>` on every platform.
   This checks selector startup, resize fallback/recovery, repository re-exec,
   and quit using Bun's native PTY support; Expect is not required.
   Windows validation uses native x64/ARM64 runners for the CLI, embedded-asset
   and interactive executable smoke checks (CI runs the tests there). Manually test
   both Windows architectures in Windows Terminal: graph/details/diffs, keyboard,
   mouse, resize, clipboard/browser actions, repo switching, and terminal restoration.
   Manually check wide/compact resizing, mouse and keyboard navigation, dialog
   return paths, and repository switching before tagging.
3. Before the pull requests, run the flake hunt on the release's feature branch, pushed, once CI passed on its last
   commit (the version bump included): the whole suite and the golden plays five times on Windows ARM64, then every
   test or play that failed at least once, with how often (`scripts/flake-hunt.ts`, in the run's summary). It must
   list none. A test or play it lists is fixed on the feature branch, not re-run, and the hunt runs again; a later
   commit that changes a test or the code it tests runs it again too. A flake found here costs a commit on the
   branch, not a fix pull request into `develop` and another into `main`.

   ```sh
   gh workflow run flake-hunt.yml --ref "$(git branch --show-current)"  # -f runner=ubuntu-24.04-arm -f runs=10
   gh run watch          # pick the Flake hunt run: the newest listed right after dispatching may still be the last
   ```

   GitHub starts a workflow by hand only when it is on the default branch (`main`), and runs the copy on the branch
   given with `--ref`.
4. Merge the release changes through `develop` and then `main`.
5. Confirm CI passes for the exact `main` commit being released, on all six
   runners. Verify the commit shown by the workflow run, not only the branch name.
   A check that failed by a flake is re-run there (`gh run rerun <id> --failed`):
   the Release counts each check's latest attempt.

```sh
git switch main
git pull --ff-only origin main
gh run list --branch main --workflow CI --limit 5
```

## Tag

Create and push an annotated version tag matching `package.json`:

```sh
version="$(bun -p "require('./package.json').version")"
git tag -a "v$version" -m "Release v$version"
git push origin "v$version"
```

## Monitor

```sh
run_id="$(gh run list --workflow Release --limit 1 --json databaseId --jq '.[0].databaseId')"
gh run watch "$run_id" --exit-status
```

The workflow checks the tag matches `package.json`, waits until CI passed for
the tagged commit on all six runners (up to 45 minutes), builds and smoke-tests
all supported platform artifacts, creates checksums, and publishes the GitHub
Release only after every matrix job succeeds.

Release assets include four macOS/Linux tarballs, Windows x64/ARM64 ZIPs,
`SHA256SUMS`, `install.sh`, and `install.ps1`. Interactive-test ZIPs are CI
artifacts only, not published release assets. Publication waits for every target
in the six-platform build matrix, including native Windows tests and smoke checks.
Windows executables are unsigned; SmartScreen reputation warnings are possible.

## Verify

`bun scripts/test-install.ts` runs offline in CI and release builds on every
platform. It checks the native installer (`install.sh` or `install.ps1`):
success, checksum/archive/download failures, preservation of an existing
installation, and cleanup. Windows checks run every case in both Windows PowerShell
5.1 and PowerShell 7 when available, covering native x64/ARM64 detection and detection
failures, automatic user/current-session PATH setup, and duplicate prevention.
The original user PATH is restored after each runtime/case.
Use a disposable Windows profile if checks might be forcibly stopped, bypassing cleanup.
Unix checks also cover glibc rejection and signing failures. These are development
regression tests, not part of normal installation.
Both installers stage the executable before replacing an existing binary.

Verify the published assets and test installation in a temporary directory:

```sh
version="$(bun -p "require('./package.json').version")"
gh release view "v$version"
test_root="$(mktemp -d)"
install_dir="$test_root/bin"
curl -fsSL https://github.com/andreduejon/codepulse/releases/latest/download/install.sh |
  CODEPULSE_INSTALL_DIR="$install_dir" sh
"$install_dir/codepulse" --version
rm -rf "$test_root"
```

After Windows assets are published, verify installation and replacement on
each native architecture in PowerShell:

```powershell
$env:CODEPULSE_VERSION = 'v<release-version>'
$env:CODEPULSE_INSTALL_DIR = Join-Path $env:TEMP ('codepulse-install-' + [guid]::NewGuid())
$savedProcessPath = $env:PATH
$userEnvironment = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('Environment')
$savedUserPath = $userEnvironment.GetValue('Path', $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
$savedUserPathKind = if ($null -ne $savedUserPath) { $userEnvironment.GetValueKind('Path') }
try {
    Invoke-WebRequest "https://github.com/andreduejon/codepulse/releases/download/$env:CODEPULSE_VERSION/install.ps1" -OutFile "$env:TEMP/codepulse-install.ps1"
    & "$env:TEMP/codepulse-install.ps1"
    Get-Command codepulse -CommandType Application | Out-Null
    & (Join-Path $env:CODEPULSE_INSTALL_DIR 'codepulse.exe') --version
    & "$env:TEMP/codepulse-install.ps1" # Verify replacement of an existing install.
} finally {
    if ($null -eq $savedUserPath) {
        $userEnvironment.DeleteValue('Path', $false)
    } else {
        $userEnvironment.SetValue('Path', $savedUserPath, $savedUserPathKind)
    }
    $userEnvironment.Dispose()
    $env:PATH = $savedProcessPath
    if ('Codepulse.EnvironmentNotifier' -as [type]) {
        $result = [UIntPtr]::Zero
        [Codepulse.EnvironmentNotifier]::SendMessageTimeout([IntPtr]0xffff, 0x001a, [UIntPtr]::Zero, 'Environment', 2, 1000, [ref]$result) | Out-Null
    }
    Remove-Item $env:CODEPULSE_INSTALL_DIR -Recurse -Force
    Remove-Item "$env:TEMP/codepulse-install.ps1" -Force
    Remove-Item Env:CODEPULSE_INSTALL_DIR, Env:CODEPULSE_VERSION
}
```
