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

const { readFile, stat } = require("node:fs/promises");
const path = require("node:path");

const profiles = {
  python: {
    label: "Python",
    executable: (options) =>
      options.testExecutable ||
      options.pythonPath ||
      options.pythonInterpreter ||
      (options.platform === "win32" ? "python" : "python3"),
    args: ["-m", "unittest", "discover", "-s", "./tests", "-p", "test_*.py"],
  },
  javascript: {
    label: "JavaScript/TypeScript",
    executable: (options) => options.testExecutable || "node",
    args: ["--test"],
  },
  go: {
    label: "Go",
    executable: (options) => options.testExecutable || "go",
    args: ["test", "./..."],
  },
  rust: {
    label: "Rust",
    executable: (options) => options.testExecutable || "cargo",
    args: ["test"],
  },
};

async function exists(filePath) {
  try {
    await stat(filePath);
    return true;
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") {
      return false;
    }
    throw error;
  }
}

async function detectLanguage(workspaceRoot) {
  if (await exists(path.join(workspaceRoot, "package.json"))) {
    return "javascript";
  }
  if (await exists(path.join(workspaceRoot, "go.mod"))) {
    return "go";
  }
  if (await exists(path.join(workspaceRoot, "Cargo.toml"))) {
    return "rust";
  }
  if (
    await exists(path.join(workspaceRoot, "tests")) ||
    await exists(path.join(workspaceRoot, "pyproject.toml")) ||
    await exists(path.join(workspaceRoot, "requirements.txt"))
  ) {
    return "python";
  }
  return "python";
}

async function resolveJavascriptRunner(workspaceRoot) {
  let packageJson;
  try {
    packageJson = JSON.parse(
      await readFile(path.join(workspaceRoot, "package.json"), "utf8"),
    );
  } catch (error) {
    if (error.code === "ENOENT") {
      return { executable: "node", args: ["--test"] };
    }
    if (error instanceof SyntaxError) {
      throw new Error(`Could not parse package.json: ${error.message}`);
    }
    throw error;
  }

  if (!packageJson || typeof packageJson !== "object" || Array.isArray(packageJson)) {
    throw new Error("package.json must contain a JSON object.");
  }

  if (
    typeof packageJson.scripts?.test !== "string" ||
    packageJson.scripts.test.trim() === ""
  ) {
    return { executable: "node", args: ["--test"] };
  }

  const declaredManager =
    typeof packageJson.packageManager === "string"
      ? packageJson.packageManager.match(/^(npm|pnpm|yarn|bun)(?:@|$)/)?.[1]
      : null;
  let manager = declaredManager;
  if (!manager) {
    if (await exists(path.join(workspaceRoot, "pnpm-lock.yaml"))) {
      manager = "pnpm";
    } else if (await exists(path.join(workspaceRoot, "yarn.lock"))) {
      manager = "yarn";
    } else if (
      (await exists(path.join(workspaceRoot, "bun.lock"))) ||
      (await exists(path.join(workspaceRoot, "bun.lockb")))
    ) {
      manager = "bun";
    } else {
      manager = "npm";
    }
  }

  return {
    executable: manager,
    args: manager === "bun" ? ["run", "test"] : ["test"],
  };
}

function resolveTestCwd(options) {
  const configuredCwd =
    options.testCwd.trim() ||
    (options.language === "python" ? options.pythonCwd.trim() : "");
  const workspaceRoot = path.resolve(options.workspaceRoot);
  const expandedCwd = configuredCwd
    .replaceAll("${workspaceFolder}", workspaceRoot)
    .replaceAll(
      "${workspaceFolderBasename}",
      path.basename(workspaceRoot),
    );
  return expandedCwd
    ? path.resolve(workspaceRoot, expandedCwd)
    : workspaceRoot;
}

function getPythonFallbackExecutable(executable, platform) {
  if (executable.includes("/") || executable.includes("\\")) {
    return "";
  }
  const command = executable.toLowerCase();
  if (platform === "win32" && command === "python3") {
    return "python";
  }
  if (platform !== "win32" && command === "python") {
    return "python3";
  }
  return "";
}

async function resolveTestRun(options) {
  const language =
    options.language && options.language !== "auto"
      ? options.language
      : await detectLanguage(options.workspaceRoot);
  const profile = profiles[language] || profiles.python;
  const customArgs = Array.isArray(options.testArgs) ? options.testArgs : [];
  const unittestArgs = Array.isArray(options.unittestArgs)
    ? options.unittestArgs
    : [];
  const javascriptRunner =
    language === "javascript" && !options.testExecutable
      ? await resolveJavascriptRunner(options.workspaceRoot)
      : { executable: "node", args: ["--test"] };
  const profileArgs =
    language === "python" && customArgs.length === 0 && unittestArgs.length > 0
      ? [
          "-m",
          "unittest",
          ...(unittestArgs[0] === "discover"
            ? unittestArgs
            : ["discover", ...unittestArgs]),
        ]
      : language === "javascript"
        ? javascriptRunner.args
        : profile.args;
  return {
    language,
    label: profile.label,
    executable:
      language === "javascript" && !options.testExecutable
        ? javascriptRunner.executable
        : profile.executable(options),
    args: customArgs.length > 0 ? customArgs : profileArgs,
  };
}

module.exports = {
  detectLanguage,
  getPythonFallbackExecutable,
  resolveJavascriptRunner,
  resolveTestCwd,
  resolveTestRun,
};
