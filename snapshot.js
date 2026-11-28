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

const { createHash } = require("node:crypto");
const { readdir, readFile, stat } = require("node:fs/promises");
const path = require("node:path");

const ignoredDirectories = new Set([
  ".git",
  ".venv",
  "venv",
  "__pycache__",
  ".pytest_cache",
  ".tox",
  ".nox",
  ".hypothesis",
  ".mypy_cache",
  ".ruff_cache",
  "htmlcov",
  "coverage",
  "target",
  "build",
  "dist",
  ".next",
  ".nuxt",
  "node_modules",
]);

function hashContent(content) {
  return createHash("sha256").update(content).digest("hex");
}

function fileSignature(fileStat) {
  return [
    fileStat.dev,
    fileStat.ino,
    fileStat.size,
    fileStat.mtimeMs,
    fileStat.ctimeMs,
  ].join(":");
}

async function listFiles(directory, relativeDirectory = "") {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];

  for (const entry of entries) {
    if (entry.isDirectory() && ignoredDirectories.has(entry.name)) {
      continue;
    }

    const relativePath = path.join(relativeDirectory, entry.name);
    const absolutePath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await listFiles(absolutePath, relativePath)));
    } else if (entry.isFile()) {
      files.push({ absolutePath, relativePath });
    }
  }

  return files;
}

class WorkspaceSnapshotCache {
  constructor(workspaceRoots) {
    this.roots = workspaceRoots.map((root) => path.resolve(root));
    this.files = new Map();
    this.initialized = false;
    this.queue = Promise.resolve();
    this.cachedSnapshot = null;
  }

  enqueue(operation) {
    const result = this.queue.then(operation);
    this.queue = result.catch(() => {});
    return result;
  }

  async initialize() {
    if (!this.initialized) {
      await this.reconcile();
    }
  }

  async reconcile() {
    return this.enqueue(() => this.reconcileFiles());
  }

  async reconcileFiles() {
    const seen = new Set();
    for (let rootIndex = 0; rootIndex < this.roots.length; rootIndex += 1) {
      const root = this.roots[rootIndex];
      for (const file of await listFiles(root)) {
        const key = this.snapshotPath(rootIndex, file.relativePath);
        seen.add(key);
        await this.updateFile(key, file.absolutePath, false);
      }
    }

    for (const key of this.files.keys()) {
      if (!seen.has(key)) {
        this.files.delete(key);
        this.cachedSnapshot = null;
      }
    }
    this.initialized = true;
  }

  async updatePath(filePath) {
    await this.initialize();
    return this.enqueue(() => this.updatePathFiles(filePath));
  }

  async updatePathFiles(filePath) {
    const absolutePath = path.resolve(filePath);
    for (let rootIndex = 0; rootIndex < this.roots.length; rootIndex += 1) {
      const root = this.roots[rootIndex];
      const relativePath = path.relative(root, absolutePath);
      if (
        path.isAbsolute(relativePath) ||
        relativePath === ".." ||
        relativePath.startsWith(`..${path.sep}`)
      ) {
        continue;
      }

      const parts = relativePath.split(path.sep);
      if (parts.some((part) => ignoredDirectories.has(part))) {
        continue;
      }
      const keyPrefix = parts.length === 1 && parts[0] === ""
        ? `${rootIndex}/`
        : `${rootIndex}/${parts.join("/")}`;

      let fileStat;
      try {
        fileStat = await stat(absolutePath);
      } catch (error) {
        if (error.code !== "ENOENT" && error.code !== "ENOTDIR") {
          throw error;
        }
        this.removePath(keyPrefix);
        continue;
      }

      if (fileStat.isDirectory()) {
        const files = await listFiles(absolutePath, relativePath);
        const seen = new Set();
        for (const file of files) {
          const key = this.snapshotPath(rootIndex, file.relativePath);
          seen.add(key);
          await this.updateFile(key, file.absolutePath, true);
        }
        for (const key of this.files.keys()) {
          const childPrefix = keyPrefix.endsWith("/")
            ? keyPrefix
            : `${keyPrefix}/`;
          if (key.startsWith(childPrefix) && !seen.has(key)) {
            this.files.delete(key);
            this.cachedSnapshot = null;
          }
        }
      } else if (fileStat.isFile()) {
        await this.updateFile(keyPrefix, absolutePath, true, fileStat);
      } else {
        this.removePath(keyPrefix);
      }
    }
  }

  async updateFile(key, filePath, force, knownStat) {
    const fileStat = knownStat ?? (await stat(filePath));
    const signature = fileSignature(fileStat);
    const existing = this.files.get(key);
    if (!force && existing?.signature === signature) {
      return;
    }

    const contentHash = hashContent(await readFile(filePath));
    if (existing?.hash !== contentHash) {
      this.cachedSnapshot = null;
    }
    this.files.set(key, { absolutePath: filePath, signature, hash: contentHash });
  }

  removePath(keyPrefix) {
    const childPrefix = keyPrefix.endsWith("/") ? keyPrefix : `${keyPrefix}/`;
    for (const key of this.files.keys()) {
      if (key === keyPrefix || key.startsWith(childPrefix)) {
        this.files.delete(key);
        this.cachedSnapshot = null;
      }
    }
  }

  snapshotPath(rootIndex, relativePath) {
    return `${rootIndex}/${relativePath.split(path.sep).join("/")}`;
  }

  async snapshot(unsavedDocuments = []) {
    await this.initialize();
    await this.queue;
    if (unsavedDocuments.length === 0 && this.cachedSnapshot !== null) {
      return this.cachedSnapshot;
    }
    const entries = new Map(
      [...this.files].map(([key, file]) => [key, file.hash]),
    );

    for (const document of unsavedDocuments) {
      const filePath = path.resolve(document.filePath);
      for (let rootIndex = 0; rootIndex < this.roots.length; rootIndex += 1) {
        const relativePath = path.relative(this.roots[rootIndex], filePath);
        const parts = relativePath.split(path.sep);
        if (
          path.isAbsolute(relativePath) ||
          relativePath === ".." ||
          relativePath.startsWith(`..${path.sep}`) ||
          parts.some((part) => ignoredDirectories.has(part))
        ) {
          continue;
        }
        entries.set(
          this.snapshotPath(rootIndex, relativePath),
          hashContent(Buffer.from(document.content)),
        );
      }
    }

    const snapshot = createHash("sha256");
    for (const [filePath, contentHash] of [...entries].sort(([left], [right]) =>
      left < right ? -1 : left > right ? 1 : 0,
    )) {
      snapshot.update(JSON.stringify([filePath, contentHash]));
      snapshot.update("\n");
    }
    const digest = snapshot.digest("hex");
    if (unsavedDocuments.length === 0) {
      this.cachedSnapshot = digest;
    }
    return digest;
  }
}

async function createWorkspaceSnapshot(workspaceRoots, unsavedDocuments = []) {
  const cache = new WorkspaceSnapshotCache(workspaceRoots);
  return cache.snapshot(unsavedDocuments);
}

module.exports = { WorkspaceSnapshotCache, createWorkspaceSnapshot };
