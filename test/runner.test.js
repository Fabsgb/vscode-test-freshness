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
const { detectLanguage, resolveTestRun } = require("../runner");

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
