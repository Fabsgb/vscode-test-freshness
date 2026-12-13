# Test Freshness

**Test Freshness** is a VS Code extension that tells you whether the last test
run still represents the current contents of your workspace.

Source repositories: [GitHub](https://github.com/Fabsgb/vscode-test-freshness)
and [Codeberg](https://codeberg.org/Fabsgb/vscode-test-freshness).

See the [changelog](CHANGELOG.md) for release history.

It provides a workspace status bar item that shows one of these states:

| State | Meaning |
| --- | --- |
| **not run** | No test result is available yet |
| **running** | The test process is active |
| **current** | Tests passed and workspace contents match the tested snapshot |
| **failed** | The latest test run failed |
| **out of date** | Workspace contents changed after the test run |
| **changed during run** | Files changed while tests were running |
| **unable to verify** | The workspace snapshot could not be checked |

The extension includes built-in profiles for Python, JavaScript/TypeScript,
Go, and Rust:

| Profile | Default command |
| --- | --- |
| Python | `python3 -m unittest discover -s ./tests -p 'test_*.py'` (Windows uses `python`) |
| JavaScript/TypeScript | Runs `package.json`'s `test` script when present; otherwise `node --test` |
| Go | `go test ./...` |
| Rust | `cargo test` |

For JavaScript/TypeScript scripts, the package manager is selected from
`package.json`'s `packageManager` field, then a recognized lockfile, and finally
defaults to npm. The recognized managers are npm, pnpm, Yarn, and Bun.
In automatic mode, all supported test projects under the first workspace folder
are run, including projects in nested directories.

Run **Test Freshness: Run All and Update Freshness** or
**Test Freshness: Cancel Current Run**
from the Command Palette, or use the status bar item to run and click it again
to cancel. Each run is compared with a deterministic snapshot of
workspace files. Unsaved editor buffers are included, and common
generated/dependency directories such as `.git`, `.venv`, `node_modules`,
`target`, `build`, and `dist` are ignored. The latest result and snapshot are
saved for the workspace and checked again when it opens.
A canceled run retains the last completed test result.
Files excluded by repository `.gitignore` rules are also omitted from snapshots.

Use `pythonTestFreshness.snapshotExclude` to add workspace-relative glob
patterns to the snapshot exclusions. Patterns support `*`, `**`, and `?`; for
example, `["coverage/**", "**/*.generated.ts"]` excludes coverage output and
generated TypeScript files.

In a multi-root workspace, the test profile and working directory use the
first workspace folder, while freshness snapshots include all workspace roots.

## Install

### Install from VS Code Marketplace

Open the extension in VS Code using <a href="vscode:extension/Fabsgb.test-freshness">the VS Code Marketplace link</a>, then select **Install**.


### Install a release

Download the latest `.vsix` from the project's
[GitHub Releases](https://github.com/Fabsgb/vscode-test-freshness/releases) or
[Codeberg Releases](https://codeberg.org/Fabsgb/vscode-test-freshness/releases)
page, then install it with:

```sh
code --install-extension <path-to-downloaded-file>.vsix
```

You can also install it through VS Code:

1. Open **Extensions**.
2. Open the `...` menu.
3. Choose **Install from VSIX...**.
4. Select the downloaded `.vsix` file.

For local development, open this repository in VS Code and press **F5**. The
Extension Development Host uses `.vscode/launch.json` and loads the extension
from the repository.

## Configure

Open VS Code Settings and configure the `pythonTestFreshness` options:

| Setting | Purpose |
| --- | --- |
| `pythonTestFreshness.testLanguage` | `auto`, `python`, `javascript`, `go`, or `rust`; auto detection checks `package.json`, `go.mod`, `Cargo.toml`, Python test directories, and Python project files |
| `pythonTestFreshness.testExecutable` | Override the executable (for example, `npx`, `pytest`, or a virtual-environment interpreter) |
| `pythonTestFreshness.testArgs` | Override the default test arguments |
| `pythonTestFreshness.testCwd` | Set the test working directory relative to the workspace root |
| `pythonTestFreshness.pythonPath` | Set a Python executable explicitly |
| `pythonTestFreshness.snapshotExclude` | Add glob patterns for files and directories to exclude from freshness snapshots |

For Python runs, executable selection is `testExecutable`, then
`pythonTestFreshness.pythonPath`, then `python.defaultInterpreterPath`, then
`python3` on Unix-like platforms (`python` on Windows). Other language profiles
use their standard executable unless `testExecutable` is set. When the Python
profile is selected and the extension's `testArgs` or `testCwd` is empty, the
extension uses `python.testing.unittestArgs` or `python.testing.cwd` if set.
Otherwise, it uses the profile's default arguments and the first workspace
folder as the working directory. These Python settings do not affect other
language profiles. If a bare `python` command is missing on Unix, the extension
tries `python3`. `testCwd` also expands `${workspaceFolder}` and
`${workspaceFolderBasename}`.

## Build from source

Clone either [GitHub](https://github.com/Fabsgb/vscode-test-freshness) or
[Codeberg](https://codeberg.org/Fabsgb/vscode-test-freshness), and install
Node.js 22 or later with npm. The extension has no runtime npm dependencies or
compile step. From the repository directory, package it with the VS Code
Extension Manager:

```sh
npx @vscode/vsce package
```

This creates a versioned `.vsix` file in the repository. Install it using
`code --install-extension <filename>.vsix` or the VS Code Extensions
**Install from VSIX...** menu.

## Run tests

Requirements: a supported Node.js version and no additional npm dependencies.

Run the complete Node.js unit test suite:

```sh
npm test
```

Run an individual test file:

```sh
node --test test/state.test.js
node --test test/snapshot.test.js
node --test test/runner.test.js
```

## License

Test Freshness is licensed under the
[GNU Affero General Public License v3.0](LICENSE).
