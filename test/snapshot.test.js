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
  WorkspaceSnapshotCache,
  createWorkspaceSnapshot,
} = require("../snapshot");

test("snapshot tracks file content and paths, but ignores generated directories", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "python-test-freshness-"));
  try {
    const sourceFile = path.join(root, "example.py");
    await writeFile(sourceFile, "value = 1\n");
    const original = await createWorkspaceSnapshot([root]);

    await mkdir(path.join(root, "node_modules"));
    await writeFile(path.join(root, "node_modules", "generated.js"), "ignored");
    assert.equal(await createWorkspaceSnapshot([root]), original);

    await writeFile(sourceFile, "value = 2\n");
    const changed = await createWorkspaceSnapshot([root]);
    assert.notEqual(changed, original);

    await writeFile(sourceFile, "value = 1\n");
    assert.equal(await createWorkspaceSnapshot([root]), original);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("snapshot combines files from separate workspace roots", async () => {
  const firstRoot = await mkdtemp(path.join(os.tmpdir(), "python-test-freshness-"));
  const secondRoot = await mkdtemp(path.join(os.tmpdir(), "python-test-freshness-"));
  try {
    await writeFile(path.join(firstRoot, "same.py"), "same");
    await writeFile(path.join(secondRoot, "same.py"), "different");

    assert.notEqual(
      await createWorkspaceSnapshot([firstRoot]),
      await createWorkspaceSnapshot([secondRoot]),
    );
    assert.notEqual(
      await createWorkspaceSnapshot([firstRoot]),
      await createWorkspaceSnapshot([firstRoot, secondRoot]),
    );
  } finally {
    await rm(firstRoot, { recursive: true, force: true });
    await rm(secondRoot, { recursive: true, force: true });
  }
});

test("snapshot includes unsaved files and unsaved content", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "python-test-freshness-"));
  try {
    const filePath = path.join(root, "example.py");
    await writeFile(filePath, "saved");
    const original = await createWorkspaceSnapshot([root]);

    const dirtyExisting = await createWorkspaceSnapshot([root], [
      { filePath, content: "unsaved" },
    ]);
    assert.notEqual(dirtyExisting, original);

    const dirtyNew = await createWorkspaceSnapshot([root], [
      { filePath: path.join(root, "new.py"), content: "unsaved new file" },
    ]);
    assert.notEqual(dirtyNew, original);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("watcher updates rehash changed files and restore the original snapshot", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "python-test-freshness-"));
  try {
    const filePath = path.join(root, "example.py");
    await writeFile(filePath, "value");
    const cache = new WorkspaceSnapshotCache([root]);
    const original = await cache.snapshot();

    await writeFile(filePath, "other");
    await cache.updatePath(filePath);
    assert.notEqual(await cache.snapshot(), original);

    await writeFile(filePath, "value");
    await cache.updatePath(filePath);
    assert.equal(await cache.snapshot(), original);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("reconciliation detects added and removed files", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "python-test-freshness-"));
  try {
    const existingFile = path.join(root, "existing.py");
    const addedFile = path.join(root, "new", "added.py");
    await writeFile(existingFile, "existing");
    const cache = new WorkspaceSnapshotCache([root]);
    const original = await cache.snapshot();

    await mkdir(path.dirname(addedFile));
    await writeFile(addedFile, "added");
    await cache.reconcile();
    const withAddedFile = await cache.snapshot();
    assert.notEqual(withAddedFile, original);

    await rm(addedFile);
    await cache.reconcile();
    assert.equal(await cache.snapshot(), original);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("the first watcher update initializes the rest of the workspace", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "python-test-freshness-"));
  try {
    const changedFile = path.join(root, "changed.py");
    const otherFile = path.join(root, "other.py");
    await writeFile(changedFile, "before");
    await writeFile(otherFile, "untouched");

    const cache = new WorkspaceSnapshotCache([root]);
    await writeFile(changedFile, "after");
    await cache.updatePath(changedFile);
    const withChange = await cache.snapshot();

    await writeFile(changedFile, "before");
    await cache.updatePath(changedFile);
    assert.notEqual(await cache.snapshot(), withChange);
    assert.equal(cache.files.size, 2);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("generated Python directories are excluded from disk and unsaved snapshots", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "python-test-freshness-"));
  try {
    const sourceFile = path.join(root, "example.py");
    await writeFile(sourceFile, "value");
    const original = await createWorkspaceSnapshot([root]);

    await mkdir(path.join(root, ".tox"));
    await writeFile(path.join(root, ".tox", "generated.py"), "ignored");
    assert.equal(await createWorkspaceSnapshot([root]), original);

    assert.equal(
      await createWorkspaceSnapshot([root], [
        { filePath: path.join(root, ".mypy_cache", "generated.py"), content: "ignored" },
      ]),
      original,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("configured glob exclusions apply to disk, watcher updates, and dirty buffers", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "python-test-freshness-"));
  try {
    const sourceFile = path.join(root, "src", "example.generated.js");
    const coverageFile = path.join(root, "coverage", "report.json");
    await mkdir(path.dirname(sourceFile), { recursive: true });
    await mkdir(path.dirname(coverageFile), { recursive: true });
    await writeFile(sourceFile, "generated");
    await writeFile(coverageFile, "report");

    const cache = new WorkspaceSnapshotCache([root], [
      "**/*.generated.js",
      "coverage/**",
    ]);
    const original = await cache.snapshot();
    await writeFile(sourceFile, "changed");
    await cache.updatePath(sourceFile);
    await writeFile(coverageFile, "updated");
    await cache.updatePath(coverageFile);
    assert.equal(await cache.snapshot(), original);

    assert.equal(
      await cache.snapshot([
        { filePath: sourceFile, content: "unsaved" },
        { filePath: path.join(root, "coverage", "new.json"), content: "unsaved" },
      ]),
      original,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("changing configured exclusions reconciles cached files", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "python-test-freshness-"));
  try {
    const generatedFile = path.join(root, "generated", "output.js");
    await mkdir(path.dirname(generatedFile));
    await writeFile(generatedFile, "generated");

    const cache = new WorkspaceSnapshotCache([root]);
    const includingGenerated = await cache.snapshot();
    cache.setExcludedPaths(["generated/**"]);
    await cache.reconcile();
    const excludingGenerated = await cache.snapshot();
    assert.notEqual(excludingGenerated, includingGenerated);

    await writeFile(generatedFile, "updated");
    await cache.reconcile();
    assert.equal(await cache.snapshot(), excludingGenerated);

    cache.setExcludedPaths([]);
    await cache.reconcile();
    assert.notEqual(await cache.snapshot(), excludingGenerated);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
