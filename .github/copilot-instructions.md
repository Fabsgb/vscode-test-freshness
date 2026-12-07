# Test Freshness

## Commands

- Run all unit tests: `npm test`
- Run one test file: `node --test test/state.test.js`, `node --test test/snapshot.test.js`, `node --test test/runner.test.js`, or `node --test test/changelog.test.js`
- Run the extension in VS Code: press F5. `.vscode/launch.json` opens an Extension Development Host with this extension loaded and the repository's parent directory as its workspace.
- Package a release: `npx @vscode/vsce package` (Node.js 22+).
- Regenerate the changelog from Git tags and commit messages: `node scripts/generate-changelog.js`.

There are no npm dependencies, compile/build step, or lint script. Unit tests use Node's built-in `node:test` and `node:assert/strict`.

## Architecture

- `extension.js` is the VS Code extension entry point from `package.json#main`.
  - Activation wires the status bar, output channel, `testFreshness.runTests` and `testFreshness.cancelTests` commands, filesystem watchers, and periodic snapshot reconciliation. The status-bar item invokes the run command, which cancels when a run is already active.
  - A run resolves a configured test profile, snapshots all open workspace roots, then starts one child process with `spawn()` and `shell: false`. Output is streamed to the output channel, and the workspace is snapshotted again after the process closes. The latest result and snapshot are saved with `workspaceState`.
  - Dirty file-backed editor documents are passed into snapshot calculation so unsaved edits affect freshness. Watcher events are debounced; a reconciliation also runs at activation and once per minute.
- `runner.js` chooses the automatic profile in this order: `package.json` (JavaScript/TypeScript), `go.mod`, `Cargo.toml`, then Python markers (`tests`, `pyproject.toml`, or `requirements.txt`); if none match it defaults to Python. Each profile supplies its standard executable and arguments, which non-empty `testArgs` can override.
- `snapshot.js` keeps a serialized cache of file metadata and SHA-256 content hashes. It produces a deterministic hash from sorted normalized relative paths and content hashes, combines multiple workspace roots, includes dirty buffers, and excludes the built-in generated/dependency directory set.
- `state.js` implements the freshness state machine. `start()` records the tested snapshot, `update()` responds to workspace changes, and `finish()` compares the final snapshot with the tested one. If the tested contents are restored, the state returns to the corresponding `current` or `failed` result.
- `scripts/generate-changelog.js` builds `CHANGELOG.md` from version tags and commit messages; release workflows run the test suite, generate the changelog, and package the extension. `test/changelog.test.js` covers changelog formatting.
- `test/state.test.js`, `test/snapshot.test.js`, and `test/runner.test.js` cover the state transitions, snapshot/cache behavior, and runner selection.

The state names are `notRun`, `running`, `changedDuringRun`, `current`, `failed`, `stale`, and `checkFailed`; keep status-bar labels and behavior in `extension.js` aligned with `TestFreshness`.

## Repository conventions

- Use CommonJS (`require`) and `"use strict"`; `package.json` targets VS Code 1.85+.
- Keep command IDs and activation events aligned between `package.json` and `extension.js`; the status-bar item and run command use `testFreshness.runTests`, while cancellation is also available as `testFreshness.cancelTests`.
- The contributed settings live under `pythonTestFreshness` in `package.json`. Python executable selection is `testExecutable`, then `pythonPath`, then `python.defaultInterpreterPath`, then `python3` on Unix-like systems or `python` on Windows. If a bare `python` command is missing on Unix, retry with `python3`; do not rewrite explicit paths. Do not use Python settings to configure other language profiles.
- Empty `testArgs` uses the selected profile defaults, except Python runs can use `python.testing.unittestArgs`; an explicit extension `testArgs` takes precedence. Empty `testCwd` uses `python.testing.cwd` for Python when set, otherwise the first workspace folder. `testCwd` expands `${workspaceFolder}` and `${workspaceFolderBasename}`. Python settings do not apply to other profiles.
- Keep the ignored-directory rules consistent for disk traversal, watcher updates, and dirty-document snapshots. Snapshot-cache operations must remain serialized and output deterministic.
- Preserve the AGPL source headers on JavaScript files.
