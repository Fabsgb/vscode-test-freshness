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
const path = require("node:path");
const vscode = require("vscode");
const { TestFreshness } = require("./state");
const { WorkspaceSnapshotCache } = require("./snapshot");
const {
  getPythonFallbackExecutable,
  resolveTestCwd,
  resolveTestRuns,
} = require("./runner");

let runningProcess;
let cancellationRequested = false;
const savedRunStorageKey = "pythonTestFreshness.lastRun";

function terminateTestProcess(child) {
  if (!child.pid) {
    if (child.kill()) {
      return Promise.resolve();
    }
    return Promise.reject(new Error("The test process could not be signaled."));
  }

  if (process.platform !== "win32") {
    try {
      process.kill(-child.pid, "SIGTERM");
      return Promise.resolve();
    } catch (error) {
      return Promise.reject(error);
    }
  }

  return new Promise((resolve, reject) => {
    let taskkill;
    try {
      taskkill = spawn(
        "taskkill",
        ["/pid", String(child.pid), "/t", "/f"],
        { shell: false, windowsHide: true, stdio: "ignore" },
      );
    } catch (error) {
      reject(error);
      return;
    }
    taskkill.once("error", reject);
    taskkill.once("close", (code) => {
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`taskkill exited with code ${code}.`));
      }
    });
  });
}

function activate(context) {
  const output = vscode.window.createOutputChannel("Test Freshness");
  let testLanguageLabel = "Tests";

  const status = vscode.window.createStatusBarItem(
    vscode.StatusBarAlignment.Left,
    0,
  );
  status.command = "testFreshness.runTests";
  status.show();

  const freshness = new TestFreshness((state) => {
    const labels = {
      notRun: [`$(circle-slash) ${testLanguageLabel}: not run`, "Run the full test suite."],
      running: [
        `$(sync~spin) ${testLanguageLabel}: running`,
        "The full test suite is running. Click to cancel.",
      ],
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
    if (runningProcess && cancellationRequested) {
      status.text = `$(sync~spin) ${testLanguageLabel}: cancelling`;
      status.tooltip = "Cancellation has been requested for the running test suite.";
    } else if (runningProcess) {
      status.text = `$(sync~spin) ${testLanguageLabel}: running`;
      status.tooltip = "The full test suite is running. Click to cancel.";
    } else {
      status.text = text;
      status.tooltip = tooltip;
    }
    status.command =
      runningProcess ||
      state === "running" ||
      state === "changedDuringRun"
        ? "testFreshness.cancelTests"
        : "testFreshness.runTests";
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
  const firstFolder = vscode.workspace.workspaceFolders?.[0];
  const extensionConfig = vscode.workspace.getConfiguration(
    "pythonTestFreshness",
    firstFolder?.uri,
  );
  let snapshotExcludes = extensionConfig.get("snapshotExclude", []);
  if (
    !Array.isArray(snapshotExcludes) ||
    snapshotExcludes.some((pattern) => typeof pattern !== "string")
  ) {
    const message =
      "pythonTestFreshness.snapshotExclude must be an array of strings.";
    output.appendLine(message);
    vscode.window.showErrorMessage(message);
    snapshotExcludes = [];
  }
  const snapshotCache = new WorkspaceSnapshotCache(
    workspaceRoots,
    snapshotExcludes,
  );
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
        const shouldReconcile =
          reconcileQueued ||
          paths.some((filePath) => path.basename(filePath) === ".gitignore");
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
  const cancelRunningTests = async () => {
    if (!runningProcess) {
      if (freshness.running) {
        cancellationRequested = true;
        status.text = `$(sync~spin) ${testLanguageLabel}: cancelling`;
        status.tooltip =
          "Cancellation has been requested for the remaining test suites.";
        output.appendLine("\nCancellation requested for the remaining test suites.");
        return;
      }
      vscode.window.showInformationMessage("No test suite is running.");
      return;
    }
    if (cancellationRequested) {
      vscode.window.showInformationMessage("Test cancellation is already in progress.");
      return;
    }

    const processToCancel = runningProcess;
    cancellationRequested = true;
    status.text = `$(sync~spin) ${testLanguageLabel}: cancelling`;
    status.tooltip =
      "Cancellation has been requested for the running test suite.";
    status.command = "testFreshness.cancelTests";
    output.appendLine("\nCancellation requested for the running test suite.");
    try {
      await terminateTestProcess(processToCancel);
    } catch (error) {
      if (runningProcess === processToCancel) {
        cancellationRequested = false;
        freshness.setState(freshness.state);
        output.appendLine(`Unable to cancel tests: ${error.message}`);
        vscode.window.showErrorMessage(
          `Could not cancel the test suite: ${error.message}`,
        );
      }
    }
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
    vscode.workspace.onDidChangeConfiguration((event) => {
      if (!event.affectsConfiguration("pythonTestFreshness.snapshotExclude")) {
        return;
      }
      const updatedExcludes = extensionConfig.get("snapshotExclude", []);
      if (
        !Array.isArray(updatedExcludes) ||
        updatedExcludes.some((pattern) => typeof pattern !== "string")
      ) {
        const message =
          "pythonTestFreshness.snapshotExclude must be an array of strings.";
        output.appendLine(message);
        vscode.window.showErrorMessage(message);
        return;
      }
      snapshotCache.setExcludedPaths(updatedExcludes);
      void checkSnapshot(true);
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
      "testFreshness.cancelTests",
      cancelRunningTests,
    ),
    vscode.commands.registerCommand(
      "testFreshness.runTests",
      async () => {
        if (runningProcess) {
          await cancelRunningTests();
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
        let testRuns;
        try {
          testRuns = await resolveTestRuns({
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
          const message = `Could not resolve the test runners: ${error.message}`;
          output.appendLine(message);
          vscode.window.showErrorMessage(message);
          return;
        }
        if (
          testRuns.some((run) => run.language === "python") &&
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
        if (
          testRuns.some((run) => run.language === "python") &&
          !configuredCwd.trim()
        ) {
          pythonCwd = pythonSettings.get("testing.cwd", "");
          if (typeof pythonCwd !== "string") {
            const message = "python.testing.cwd must be a string.";
            output.appendLine(message);
            vscode.window.showErrorMessage(message);
            return;
          }
        }
        const testRunsWithCwd = testRuns.map((run) => ({
          ...run,
          cwd:
            configuredCwd.trim() ||
            (run.language === "python" && pythonCwd.trim())
              ? resolveTestCwd({
                  workspaceRoot: folder.uri.fsPath,
                  language: run.language,
                  testCwd: configuredCwd,
                  pythonCwd: run.language === "python" ? pythonCwd : "",
                })
              : run.workspaceRoot,
        }));
        testLanguageLabel =
          testRunsWithCwd.length > 1
            ? "All tests"
            : testRunsWithCwd[0].label;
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

        const previousRun = {
          snapshot: freshness.snapshot,
          result: freshness.result,
        };
        output.clear();
        output.appendLine(
          `Running ${testRunsWithCwd.length} detected test suite${testRunsWithCwd.length === 1 ? "" : "s"}:`,
        );
        for (const testRun of testRunsWithCwd) {
          output.appendLine(
            `- ${testRun.label}: ${testRun.executable} ${testRun.args.join(" ")} (${testRun.cwd})`,
          );
        }
        output.show(true);
        cancellationRequested = false;
        freshness.start(runSnapshot);
        status.command = "testFreshness.cancelTests";

        const cancellationNotification = vscode.window.showInformationMessage(
          `${testRunsWithCwd.length === 1 ? testRunsWithCwd[0].label : "All"} tests are running.`,
          "Cancel",
        );
        if (
          cancellationNotification &&
          typeof cancellationNotification.then === "function"
        ) {
          void cancellationNotification.then((selection) => {
            if (selection === "Cancel") {
              void cancelRunningTests();
            }
          });
        }

        let failedToStart = false;
        let passed = true;
        const runTestProcess = (testRun) =>
          new Promise((resolve) => {
            const fallbackExecutable =
              testRun.language === "python"
                ? getPythonFallbackExecutable(
                    testRun.executable,
                    process.platform,
                  )
                : "";
            const startProcess = (command) => {
              let child;
              try {
                child = spawn(command, testRun.args, {
                  cwd: testRun.cwd,
                  shell: false,
                  detached: process.platform !== "win32",
                });
              } catch (error) {
                if (
                  error.code === "ENOENT" &&
                  command === testRun.executable &&
                  fallbackExecutable &&
                  !cancellationRequested
                ) {
                  output.appendLine(
                    `Unable to start ${testRun.executable}; retrying with ${fallbackExecutable}.`,
                  );
                  startProcess(fallbackExecutable);
                  return;
                }
                output.appendLine(
                  `Unable to start ${testRun.label} tests: ${error.message}`,
                );
                vscode.window.showErrorMessage(
                  `Could not start ${testRun.label} tests: ${error.message}`,
                );
                resolve({ passed: false, failedToStart: true });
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
                  command === testRun.executable &&
                  fallbackExecutable &&
                  !cancellationRequested
                ) {
                  retrying = true;
                  output.appendLine(
                    `${testRun.executable} was not found; retrying with ${fallbackExecutable}.`,
                  );
                  startProcess(fallbackExecutable);
                  return;
                }
                if (settled) {
                  return;
                }
                settled = true;
                if (runningProcess === child) {
                  runningProcess = undefined;
                }
                output.appendLine(
                  `Unable to start ${testRun.label} tests: ${error.message}`,
                );
                vscode.window.showErrorMessage(
                  `Could not start ${testRun.label} tests: ${error.message}`,
                );
                resolve({ passed: false, failedToStart: true });
              });
              child.once("close", (code) => {
                if (!retrying && !settled) {
                  settled = true;
                  if (runningProcess === child) {
                    runningProcess = undefined;
                  }
                  resolve({ passed: code === 0, failedToStart: false });
                }
              });
            };
            startProcess(testRun.executable);
          });

        for (const testRun of testRunsWithCwd) {
          if (cancellationRequested) {
            break;
          }
          output.appendLine(`\nRunning ${testRun.label} tests...`);
          const result = await runTestProcess(testRun);
          if (!result.passed) {
            passed = false;
          }
          if (result.failedToStart) {
            failedToStart = true;
          }
        }

        const wasCancelled = cancellationRequested;
        cancellationRequested = false;
        runningProcess = undefined;
        let currentSnapshot = null;
        try {
          await snapshotCache.reconcile();
          currentSnapshot = await createCurrentSnapshot();
        } catch (error) {
          output.appendLine(`Unable to check workspace snapshot: ${error.message}`);
        }
        if (wasCancelled) {
          freshness.restore(previousRun.snapshot, previousRun.result);
          freshness.update(currentSnapshot);
          output.appendLine("Test run canceled; the previous result was retained.");
          vscode.window.showInformationMessage(
            `${testLanguageLabel} test run canceled.`,
          );
        } else {
          freshness.finish(passed && !failedToStart, currentSnapshot);
          try {
            await context.workspaceState.update(savedRunStorageKey, {
              snapshot: runSnapshot,
              result: passed && !failedToStart ? "current" : "failed",
            });
          } catch (error) {
            output.appendLine(`Unable to save test result: ${error.message}`);
            vscode.window.showErrorMessage(
              `Could not save the ${testLanguageLabel} test result: ${error.message}`,
            );
          }
        }
        if (!wasCancelled && !failedToStart) {
          vscode.window.showInformationMessage(
            passed
              ? `${testLanguageLabel} passed.`
              : `${testLanguageLabel} failed.`,
          );
        }
      },
    ),
  );
}

function deactivate() {
  if (runningProcess) {
    void terminateTestProcess(runningProcess).catch((error) => {
      console.error(`Unable to stop the running test process: ${error.message}`);
    });
  }
}

module.exports = { activate, deactivate };
