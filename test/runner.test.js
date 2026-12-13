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

const assert = require("node:assert/strict");
const { mkdtemp, mkdir, rm, writeFile } = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");
const {
  detectLanguage,
  findTestProjects,
  getPythonFallbackExecutable,
  resolveTestCwd,
  resolveTestRun,
  resolveTestRuns,
} = require("../runner");

test("built-in language profiles use standard commands", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "test-freshness-"));
  try {
    const cases = [
      ["python", "python3", ["-m", "unittest", "discover"]],
      ["javascript", "node", ["--test"]],
      ["go", "go", ["test", "./..."]],
      ["rust", "cargo", ["test"]],
    ];
    for (const [language, executable, argsPrefix] of cases) {
      const result = await resolveTestRun({
        language,
        workspaceRoot: root,
        testArgs: [],
        testExecutable: "",
        platform: "linux",
      });
      assert.equal(result.executable, executable);
      assert.deepEqual(result.args.slice(0, argsPrefix.length), argsPrefix);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("custom executable and arguments override a profile", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "test-freshness-"));
  try {
    const result = await resolveTestRun({
      language: "javascript",
      workspaceRoot: root,
      testExecutable: "npx",
      testArgs: ["vitest", "run"],
      platform: "linux",
    });
    assert.equal(result.executable, "npx");
    assert.deepEqual(result.args, ["vitest", "run"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("JavaScript runs a package test script with its selected package manager", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "test-freshness-"));
  try {
    await writeFile(
      path.join(root, "package.json"),
      JSON.stringify({
        packageManager: "pnpm@9.0.0",
        scripts: { test: "vitest run" },
      }),
    );
    await writeFile(path.join(root, "package-lock.json"), "{}");

    const result = await resolveTestRun({
      language: "javascript",
      workspaceRoot: root,
      testArgs: [],
      testExecutable: "",
      platform: "linux",
    });

    assert.equal(result.executable, "pnpm");
    assert.deepEqual(result.args, ["test"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("JavaScript detects package managers from lockfiles and falls back without a test script", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "test-freshness-"));
  try {
    await writeFile(
      path.join(root, "package.json"),
      JSON.stringify({ scripts: { test: "jest" } }),
    );
    await writeFile(path.join(root, "bun.lock"), "");

    const bunResult = await resolveTestRun({
      language: "javascript",
      workspaceRoot: root,
      testArgs: [],
      testExecutable: "",
      platform: "linux",
    });
    assert.equal(bunResult.executable, "bun");
    assert.deepEqual(bunResult.args, ["run", "test"]);

    await writeFile(
      path.join(root, "package.json"),
      JSON.stringify({ scripts: { build: "tsc" } }),
    );
    const fallbackResult = await resolveTestRun({
      language: "javascript",
      workspaceRoot: root,
      testArgs: [],
      testExecutable: "",
      platform: "linux",
    });
    assert.equal(fallbackResult.executable, "node");
    assert.deepEqual(fallbackResult.args, ["--test"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Python unittest settings supply discovery arguments only when testArgs are empty", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "test-freshness-"));
  try {
    const result = await resolveTestRun({
      language: "python",
      workspaceRoot: root,
      testArgs: [],
      unittestArgs: ["-v", "-s", ".", "-p", "*test*.py"],
      platform: "linux",
    });
    assert.deepEqual(result.args, [
      "-m",
      "unittest",
      "discover",
      "-v",
      "-s",
      ".",
      "-p",
      "*test*.py",
    ]);

    const explicitArgs = await resolveTestRun({
      language: "python",
      workspaceRoot: root,
      testArgs: ["-m", "pytest"],
      unittestArgs: ["-v", "-s", "."],
      platform: "linux",
    });
    assert.deepEqual(explicitArgs.args, ["-m", "pytest"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Python unittest settings do not affect other language profiles", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "test-freshness-"));
  try {
    const result = await resolveTestRun({
      language: "javascript",
      workspaceRoot: root,
      testArgs: [],
      unittestArgs: ["-v", "-s", "."],
      platform: "linux",
    });
    assert.deepEqual(result.args, ["--test"]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("Python cwd is a fallback and extension cwd takes precedence", () => {
  const root = path.resolve("/workspace");
  assert.equal(
    resolveTestCwd({
      workspaceRoot: root,
      language: "python",
      testCwd: "",
      pythonCwd: "python-tests",
    }),
    path.join(root, "python-tests"),
  );
  assert.equal(
    resolveTestCwd({
      workspaceRoot: root,
      language: "python",
      testCwd: "custom-tests",
      pythonCwd: "python-tests",
    }),
    path.join(root, "custom-tests"),
  );
  assert.equal(
    resolveTestCwd({
      workspaceRoot: root,
      language: "javascript",
      testCwd: "",
      pythonCwd: "python-tests",
    }),
    root,
  );
  assert.equal(
    resolveTestCwd({
      workspaceRoot: root,
      language: "python",
      testCwd: "${workspaceFolder}",
      pythonCwd: "",
    }),
    root,
  );
});

test("missing bare Python launchers have platform-aware alternatives", () => {
  assert.equal(getPythonFallbackExecutable("python", "linux"), "python3");
  assert.equal(getPythonFallbackExecutable("python3", "win32"), "python");
  assert.equal(
    getPythonFallbackExecutable("/venv/bin/python", "linux"),
    "",
  );
  assert.equal(getPythonFallbackExecutable("node", "linux"), "");
});

test("auto detection recognizes supported workspace manifests", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "test-freshness-"));
  try {
    await writeFile(path.join(root, "package.json"), "{}");
    assert.equal(await detectLanguage(root), "javascript");

    await rm(path.join(root, "package.json"));
    await writeFile(path.join(root, "go.mod"), "module example\n");
    assert.equal(await detectLanguage(root), "go");

    await rm(path.join(root, "go.mod"));
    await writeFile(path.join(root, "Cargo.toml"), "[package]\n");
    assert.equal(await detectLanguage(root), "rust");

    await rm(path.join(root, "Cargo.toml"));
    await mkdir(path.join(root, "tests"));
    assert.equal(await detectLanguage(root), "python");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("auto mode resolves all supported test projects, including nested projects", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "test-freshness-"));
  try {
    await mkdir(path.join(root, "tests"));
    await writeFile(path.join(root, "tests", "test_sample.py"), "");
    await writeFile(
      path.join(root, "package.json"),
      JSON.stringify({ scripts: { test: "node --test" } }),
    );
    await writeFile(path.join(root, "go.mod"), "module example\n");
    await mkdir(path.join(root, "rust-project"), { recursive: true });
    await writeFile(path.join(root, "rust-project", "Cargo.toml"), "[package]\n");
    await mkdir(path.join(root, "node_modules", "nested"), { recursive: true });
    await writeFile(path.join(root, "node_modules", "nested", "Cargo.toml"), "");

    const projects = await findTestProjects(root);
    assert.deepEqual(
      projects.map(({ language, root: projectRoot }) => [
        language,
        path.relative(root, projectRoot) || ".",
      ]),
      [
        ["go", "."],
        ["javascript", "."],
        ["python", "."],
        ["rust", "rust-project"],
      ],
    );

    const runs = await resolveTestRuns({
      language: "auto",
      workspaceRoot: root,
      testArgs: [],
      testExecutable: "",
      unittestArgs: [],
      platform: "linux",
    });
    assert.deepEqual(
      runs.map(({ language, workspaceRoot }) => [
        language,
        path.relative(root, workspaceRoot) || ".",
      ]),
      [
        ["go", "."],
        ["javascript", "."],
        ["python", "."],
        ["rust", "rust-project"],
      ],
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
