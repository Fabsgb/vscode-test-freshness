# Test Freshness

## Commands

- Run the complete Node.js unit test suite: `npm test`
- Run one test file: `node --test test/state.test.js` or `node --test test/snapshot.test.js`
- Run the extension: open this repository in VS Code and press F5; `.vscode/launch.json` starts an Extension Development Host using `--extensionDevelopmentPath=${workspaceFolder}`.
- Run the configured tests through VS Code: open the Command Palette and run `Tests: Run All and Update Freshness`, or click the status bar item.
- Default Python test command: `python3 -m unittest discover -s ./tests -p 'test_*.py'`
- Supported language profiles: Python, JavaScript/TypeScript, Go, and Rust.

There is no package dependency install, build, packaging, or lint script. The implementation uses VS Code APIs and Node.js built-ins only.

## Architecture

- `extension.js` is the VS Code extension entry point from `package.json#main`.
  - `activate()` creates the status bar item, output channel, file/watcher subscriptions, snapshot polling, and the `pythonTestFreshness.runTests` command.
  - `runTests` resolves the interpreter and test working directory from VS Code settings, captures a snapshot before spawning Python, streams test output, and captures another snapshot after the process closes.
  - Python execution is a direct `spawn()` with `shell: false`; at most one test process is allowed at a time.
- `state.js` owns the freshness state machine. `TestFreshness.start()` and `finish()` compare the tested snapshot with subsequent snapshots; `update()` distinguishes a running change from a stale result and restores `current` or `failed` if the tested contents are restored.
- `snapshot.js` creates a deterministic SHA-256 workspace snapshot. It recursively reads files across all workspace roots, includes unsaved VS Code document contents supplied by the extension, and combines relative paths with a per-root index.
- `runner.js` detects supported workspace types and resolves each language's standard executable and test arguments.
- `test/state.test.js` and `test/snapshot.test.js` test state transitions and snapshot behavior with Node's built-in `node:test` runner.

The extension's status states are `notRun`, `running`, `changedDuringRun`, `current`, `failed`, `stale`, and `checkFailed`; keep these names and their UI labels in `extension.js` aligned with `TestFreshness`.

## Repository conventions

- Use CommonJS (`require`) and `"use strict"`; target the VS Code 1.85 API and Node.js built-ins.
- Add tests with `node:test` and `node:assert/strict`, using temporary directories for filesystem behavior.
- Preserve dirty VS Code buffers in snapshot checks: the extension passes unsaved file documents to `createWorkspaceSnapshot()` rather than relying only on disk contents.
- Snapshot generation must be deterministic: sort files by normalized relative path and hash path/content pairs.
- Keep generated/dependency directories out of snapshots. The shared ignore set in `snapshot.js` currently includes `.git`, `.venv`, `venv`, `__pycache__`, `.pytest_cache`, and `node_modules`; update snapshot traversal and unsaved-document filtering together if that set changes.
- Snapshot checks may run concurrently; `extension.js` serializes overlapping checks with `checkingSnapshot`/`checkQueued`, and the text and file watcher changes are debounced by 250 ms before checking.
- Test configuration belongs in `package.json` under `pythonTestFreshness`; interpreter resolution is configured Python path, then `python.defaultInterpreterPath`, then platform fallback (`python` on Windows, `python3` elsewhere).
- Preserve the AGPL source headers on JavaScript files unless the repository licensing policy changes.
