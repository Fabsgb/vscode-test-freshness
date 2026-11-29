/*
 * Copyright (C) 2026  Fabsgb (https://github.com/Fabsgb, https://codeberg.org/Fabsgb)
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU Affero General Public License as
 * published by the Free Software Foundation, either version 3 of the
 * License, or (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */
"use strict";

const { spawn } = require("node:child_process");
const vscode = require("vscode");
const { TestFreshness } = require("./state");
const { WorkspaceSnapshotCache } = require("./snapshot");
const {
  getPythonFallbackExecutable,
  resolveTestCwd,
  resolveTestRun,
} = require("./runner");

let runningProcess;
const savedRunStorageKey = "pythonTestFreshness.lastRun";

function activate(context) {
  const output = vscode.window.createOutputChannel("Test Freshness");
  let testLanguageLabel = "Tests";

  const status = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Left,
    0,
  );
  status.command = "pythonTestFreshness.runTests";
  status.show();

  const freshness = new TestFreshness((state) => {
    const labels = {
      notRun: [`$(circle-slash) ${testLanguageLabel}: not run`, "Run the full test suite."],
      running: [`$(sync~spin) ${testLanguageLabel}: running`, "The full test suite is running."],
      changedDuringRun: [
        `$(warning) ${testLanguageLabel}: changed during run`,
        "Workspace files changed while the test suite was running.",
      ],
      current: [
        `$(pass) ${testLanguageLabel}: current`,
        "The full test suite passed and workspace contents match its snapshot.",
      ],
      failed: [
        `$(error) ${testLanguageLabel}: failed`,
        "The latest full test run failed. Click to run it again.",
      ],
      stale: [
        `$(warning) ${testLanguageLabel}: out of date`,
        "Workspace contents differ from the snapshot tested. Click to rerun.",
      ],
      checkFailed: [
        `$(warning) ${testLanguageLabel}: unable to verify`,
        "Could not compare workspace contents with the tested snapshot.",
      ],
    };
    const [text, tooltip] = labels[state];
    status.text = text;
    status.tooltip = tooltip;
  });
  freshness.setState("notRun");
  const savedRun = context.workspaceState.get(savedRunStorageKey);
  if (
    savedRun &&
    typeof savedRun.snapshot === "string" &&
    /^[a-f0-9]{64}$/.test(savedRun.snapshot) &&
    (savedRun.result === "current" || savedRun.result === "failed")
  ) {
    freshness.restore(savedRun.snapshot, savedRun.result);
  }

  const workspaceRoots = (vscode.workspace.workspaceFolders ?? []).map(
    (folder) => folder.uri.fsPath,
  );
  const snapshotCache = new WorkspaceSnapshotCache(workspaceRoots);
  const createCurrentSnapshot = () =>
    snapshotCache.snapshot(
      (vscode.workspace.textDocuments ?? [])
        .filter((document) => document.uri.scheme === "file" && document.isDirty)
        .map((document) => ({
          filePath: document.uri.fsPath,
          content: document.getText(),
        })),
    );
  let checkingSnapshot = false;
  let reconcileQueued = false;
  const pendingPaths = new Set();
  const checkSnapshot = async (reconcile = false) => {
    reconcileQueued ||= reconcile;
    if (checkingSnapshot) {
      return;
    }
    checkingSnapshot = true;
    try {
      do {
        const paths = [...pendingPaths];
        pendingPaths.clear();
        const shouldReconcile = reconcileQueued;
        reconcileQueued = false;
        try {
          if (shouldReconcile) {
            await snapshotCache.reconcile();
          }
          for (const filePath of paths) {
            await snapshotCache.updatePath(filePath);
          }
          freshness.update(await createCurrentSnapshot());
        } catch (error) {
          freshness.update(null);
          output.appendLine(`Unable to check workspace snapshot: ${error.message}`);
        }
      } while (pendingPaths.size > 0 || reconcileQueued);
    } finally {
      checkingSnapshot = false;
    }
  };
  let debounceTimer;
  const scheduleSnapshotCheck = (uri) => {
    if (uri?.scheme === "file") {
      pendingPaths.add(uri.fsPath);
    }
    clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => checkSnapshot(), 250);
  };
  const snapshotInterval = setInterval(() => checkSnapshot(true), 60_000);
  void checkSnapshot(true);

  for (const folder of vscode.workspace.workspaceFolders ?? []) {
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(folder, "**/*"),
    );
    context.subscriptions.push(
      watcher,
      watcher.onDidChange(scheduleSnapshotCheck),
      watcher.onDidCreate(scheduleSnapshotCheck),
      watcher.onDidDelete(scheduleSnapshotCheck),
    );
  }

  context.subscriptions.push(
    vscode.workspace.onDidChangeTextDocument((event) => {
      if (event.document.uri.scheme === "file") {
        scheduleSnapshotCheck();
      }
    }),
    {
      dispose: () => {
        clearTimeout(debounceTimer);
        clearInterval(snapshotInterval);
      },
    },
    status,
    output,
    vscode.commands.registerCommand(
      "pythonTestFreshness.runTests",
      async () => {
        if (runningProcess) {
          vscode.window.showInformationMessage(
            "A test suite is already running.",
          );
          return;
        }

        const folder = vscode.workspace.workspaceFolders?.[0];
        if (!folder) {
          vscode.window.showErrorMessage(
            "Open a workspace folder before running tests.",
          );
          return;
        }

        const config = vscode.workspace.getConfiguration(
          "pythonTestFreshness",
          folder.uri,
        );
        const configuredPath = config.get("pythonPath", "");
        const testLanguage = config.get("testLanguage", "auto");
        const testExecutable = config.get("testExecutable", "");
        const pythonSettings = vscode.workspace.getConfiguration(
          "python",
          folder.uri,
        );
        const interpreter = pythonSettings.get("defaultInterpreterPath", "");
        const configuredArgs = config.get("testArgs", []);
        if (
          !Array.isArray(configuredArgs) ||
          configuredArgs.some((arg) => typeof arg !== "string")
        ) {
          const message =
            "pythonTestFreshness.testArgs must be an array of strings.";
          output.appendLine(message);
          vscode.window.showErrorMessage(message);
          return;
        }
        const unittestArgs = pythonSettings.get("testing.unittestArgs", []);
        const configuredCwd = config.get("testCwd", "");
        if (typeof configuredCwd !== "string") {
          const message = "pythonTestFreshness.testCwd must be a string.";
          output.appendLine(message);
          vscode.window.showErrorMessage(message);
          return;
        }
        let testRun;
        try {
          testRun = await resolveTestRun({
            language: testLanguage,
            workspaceRoot: folder.uri.fsPath,
            testExecutable:
              typeof testExecutable === "string" ? testExecutable.trim() : "",
            pythonPath:
              typeof configuredPath === "string" ? configuredPath.trim() : "",
            pythonInterpreter:
              typeof interpreter === "string" ? interpreter.trim() : "",
            testArgs: configuredArgs,
            unittestArgs,
            platform: process.platform,
          });
        } catch (error) {
          const message = `Could not resolve the test runner: ${error.message}`;
          output.appendLine(message);
          vscode.window.showErrorMessage(message);
          return;
        }
        if (
          testRun.language === "python" &&
          configuredArgs.length === 0 &&
          (!Array.isArray(unittestArgs) ||
            unittestArgs.some((arg) => typeof arg !== "string"))
        ) {
          const message =
            "python.testing.unittestArgs must be an array of strings.";
          output.appendLine(message);
          vscode.window.showErrorMessage(message);
          return;
        }
        let pythonCwd = "";
        if (testRun.language === "python" && !configuredCwd.trim()) {
          pythonCwd = pythonSettings.get("testing.cwd", "");
          if (typeof pythonCwd !== "string") {
            const message = "python.testing.cwd must be a string.";
            output.appendLine(message);
            vscode.window.showErrorMessage(message);
            return;
          }
        }
        const cwd = resolveTestCwd({
          workspaceRoot: folder.uri.fsPath,
          language: testRun.language,
          testCwd: configuredCwd,
          pythonCwd,
        });
        const executable = testRun.executable;
        const args = testRun.args;
        testLanguageLabel = testRun.label;
        freshness.setState(freshness.state);

        let runSnapshot;
        try {
          await snapshotCache.reconcile();
          runSnapshot = await createCurrentSnapshot();
        } catch (error) {
          freshness.update(null);
          output.appendLine(`Unable to create workspace snapshot: ${error.message}`);
          vscode.window.showErrorMessage(
            `Could not create a workspace snapshot: ${error.message}`,
          );
          return;
        }

        output.clear();
        output.appendLine(`Running: ${executable} ${args.join(" ")}`);
        output.appendLine(`Working directory: ${cwd}`);
        output.show(true);
        freshness.start(runSnapshot);

        let failedToStart = false;
        let passed;
        try {
          passed = await new Promise((resolve) => {
            const fallbackExecutable =
              testRun.language === "python"
                ? getPythonFallbackExecutable(executable, process.platform)
                : "";
            const startProcess = (command) => {
              let child;
              try {
                child = spawn(command, args, { cwd, shell: false });
              } catch (error) {
                if (
                  error.code === "ENOENT" &&
                  command === executable &&
                  fallbackExecutable
                ) {
                  output.appendLine(
                    `\nUnable to start ${executable}; retrying with ${fallbackExecutable}.`,
                  );
                  startProcess(fallbackExecutable);
                  return;
                }
                failedToStart = true;
                output.appendLine(`\nUnable to start tests: ${error.message}`);
                vscode.window.showErrorMessage(
                  `Could not start ${testRun.label} tests: ${error.message}`,
                );
                resolve(false);
                return;
              }
              runningProcess = child;
              let retrying = false;
              let settled = false;

              child.stdout.on("data", (chunk) => output.append(chunk.toString()));
              child.stderr.on("data", (chunk) => output.append(chunk.toString()));
              child.once("error", (error) => {
                if (
                  error.code === "ENOENT" &&
                  command === executable &&
                  fallbackExecutable
                ) {
                  retrying = true;
                  output.appendLine(
                    `\n${executable} was not found; retrying with ${fallbackExecutable}.`,
                  );
                  startProcess(fallbackExecutable);
                  return;
                }
                if (settled) {
                  return;
                }
                settled = true;
                failedToStart = true;
                output.appendLine(`\nUnable to start tests: ${error.message}`);
                vscode.window.showErrorMessage(
                  `Could not start ${testRun.label} tests: ${error.message}`,
                );
                resolve(false);
              });
              child.once("close", (code) => {
                if (!retrying && !settled) {
                  settled = true;
                  resolve(code === 0);
                }
              });
            };
            startProcess(executable);
          });
        } catch (error) {
          failedToStart = true;
          passed = false;
          output.appendLine(`Unable to start tests: ${error.message}`);
        }

        runningProcess = undefined;
        let currentSnapshot = null;
        try {
          await snapshotCache.reconcile();
          currentSnapshot = await createCurrentSnapshot();
        } catch (error) {
          output.appendLine(`Unable to check workspace snapshot: ${error.message}`);
        }
        freshness.finish(passed && !failedToStart, currentSnapshot);
        try {
          await context.workspaceState.update(savedRunStorageKey, {
            snapshot: runSnapshot,
            result: passed && !failedToStart ? "current" : "failed",
          });
        } catch (error) {
          output.appendLine(`Unable to save test result: ${error.message}`);
          vscode.window.showErrorMessage(
            `Could not save the ${testRun.label} test result: ${error.message}`,
          );
        }
        if (!failedToStart) {
          vscode.window.showInformationMessage(
            passed
              ? `${testRun.label} tests passed.`
              : `${testRun.label} tests failed.`,
          );
        }
      },
    ),
  );
}

function deactivate() {
  if (runningProcess) {
    runningProcess.kill();
  }
}

module.exports = { activate, deactivate };
