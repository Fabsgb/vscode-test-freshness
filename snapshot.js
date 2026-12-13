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

function compileExcludePatterns(patterns) {
  if (
    !Array.isArray(patterns) ||
    patterns.some((pattern) => typeof pattern !== "string")
  ) {
    throw new TypeError("Snapshot exclusions must be an array of strings.");
  }

  return patterns
    .map((pattern) => pattern.replaceAll("\\", "/").replace(/^\/+|\/+$/g, ""))
    .filter(Boolean)
    .map((pattern) => {
      let source = "^";
      for (let index = 0; index < pattern.length; index += 1) {
        const character = pattern[index];
        if (character === "*" && pattern[index + 1] === "*") {
          if (pattern[index + 2] === "/") {
            source += "(?:.*/)?";
            index += 2;
          } else {
            source += ".*";
            index += 1;
          }
        } else if (character === "*") {
          source += "[^/]*";
        } else if (character === "?") {
          source += "[^/]";
        } else {
          source += /[.+^${}()|[\]\\]/.test(character)
            ? `\\${character}`
            : character;
        }
      }
      return new RegExp(`${source}$`);
    });
}

function matchesExcludedPath(relativePath, patterns) {
  let candidate = relativePath.split(path.sep).join("/");
  while (candidate) {
    if (
      patterns.some(
        (pattern) =>
          pattern.test(candidate) || pattern.test(`${candidate}/__entry__`),
      )
    ) {
      return true;
    }
    const separator = candidate.lastIndexOf("/");
    if (separator < 0) {
      break;
    }
    candidate = candidate.slice(0, separator);
  }
  return false;
}

function globToRegExp(pattern) {
  let source = "^";
  for (let index = 0; index < pattern.length; index += 1) {
    const character = pattern[index];
    if (character === "*" && pattern[index + 1] === "*") {
      if (pattern[index + 2] === "/") {
        source += "(?:.*/)?";
        index += 2;
      } else {
        source += ".*";
        index += 1;
      }
    } else if (character === "*") {
      source += "[^/]*";
    } else if (character === "?") {
      source += "[^/]";
    } else if (character === "[" && pattern.indexOf("]", index + 1) !== -1) {
      const end = pattern.indexOf("]", index + 1);
      source += pattern.slice(index, end + 1);
      index = end;
    } else {
      source += /[.+^${}()|[\]\\]/.test(character)
        ? `\\${character}`
        : character;
    }
  }
  return new RegExp(`${source}$`);
}

function parseGitignore(contents, basePath) {
  return contents
    .split(/\r?\n/)
    .flatMap((rawLine) => {
      if (!rawLine || /^\s*$/.test(rawLine)) {
        return [];
      }
      let pattern = rawLine.replace(/(?<!\\)\s+$/, "");
      if (!pattern) {
        return [];
      }
      if (pattern.startsWith("\\#") || pattern.startsWith("\\!")) {
        pattern = pattern.slice(1);
      } else if (pattern.startsWith("#")) {
        return [];
      }

      const negated = pattern.startsWith("!");
      if (negated) {
        pattern = pattern.slice(1);
      }
      if (!pattern) {
        return [];
      }

      const directoryOnly = pattern.endsWith("/");
      const anchored = pattern.startsWith("/");
      pattern = pattern.replace(/^\/+/, "").replace(/\/+$/, "");
      if (!pattern) {
        return [];
      }
      const hasSlash = pattern.includes("/");
      return [
        {
          basePath,
          anchored,
          directoryOnly,
          hasSlash,
          negated,
          pattern: globToRegExp(pattern),
        },
      ];
    });
}

function gitignoreRuleMatches(relativePath, rule, isDirectory) {
  let candidate = relativePath;
  let candidateIsDirectory = isDirectory;
  while (candidate && candidate !== ".") {
    if (rule.basePath) {
      if (!candidate.startsWith(`${rule.basePath}/`)) {
        if (candidate !== rule.basePath) {
          return false;
        }
        candidate = ".";
      } else {
        candidate = candidate.slice(rule.basePath.length + 1);
      }
    }

    if (
      candidate &&
      candidate !== "." &&
      (!rule.directoryOnly || candidateIsDirectory)
    ) {
      if (rule.hasSlash) {
        if (rule.pattern.test(candidate)) {
          return true;
        }
      } else if (rule.anchored) {
        if (rule.pattern.test(candidate)) {
          return true;
        }
      } else if (
        candidate.split("/").some((part) => rule.pattern.test(part))
      ) {
        return true;
      }
    }

    const separator = candidate.lastIndexOf("/");
    if (separator < 0) {
      break;
    }
    candidate = candidate.slice(0, separator);
    candidateIsDirectory = true;
    if (rule.basePath && candidate === rule.basePath) {
      candidate = ".";
    }
  }
  return false;
}

function isGitignored(relativePath, rules, isDirectory = false) {
  let ignored = false;
  for (const rule of rules) {
    if (gitignoreRuleMatches(relativePath, rule, isDirectory)) {
      ignored = !rule.negated;
    }
  }
  return ignored;
}

async function listFiles(
  directory,
  relativeDirectory = "",
  isExcluded = () => false,
  inheritedGitignoreRules = [],
  collectedGitignoreRules = [],
) {
  const entries = await readdir(directory, { withFileTypes: true });
  let gitignoreRules = inheritedGitignoreRules;
  try {
    const contents = await readFile(path.join(directory, ".gitignore"), "utf8");
    const localRules = parseGitignore(contents, relativeDirectory);
    gitignoreRules = [...inheritedGitignoreRules, ...localRules];
    collectedGitignoreRules.push(...localRules);
  } catch (error) {
    if (error.code !== "ENOENT") {
      throw error;
    }
  }
  const files = [];

  for (const entry of entries) {
    const relativePath = path.join(relativeDirectory, entry.name);
    const absolutePath = path.join(directory, entry.name);
    const normalizedPath = relativePath.split(path.sep).join("/");
    if (entry.isDirectory()) {
      if (
        ignoredDirectories.has(entry.name) ||
        isExcluded(relativePath) ||
        isGitignored(normalizedPath, gitignoreRules, true)
      ) {
        continue;
      }
      files.push(
        ...(await listFiles(
          absolutePath,
          relativePath,
          isExcluded,
          gitignoreRules,
          collectedGitignoreRules,
        )),
      );
    } else if (
      entry.isFile() &&
      !isExcluded(relativePath) &&
      !isGitignored(normalizedPath, gitignoreRules, false)
    ) {
      files.push({ absolutePath, relativePath });
    }
  }

  return files;
}

class WorkspaceSnapshotCache {
  constructor(workspaceRoots, excludedPaths = []) {
    this.roots = workspaceRoots.map((root) => path.resolve(root));
    this.setExcludedPaths(excludedPaths);
    this.gitignoreRules = this.roots.map(() => []);
    this.files = new Map();
    this.initialized = false;
    this.queue = Promise.resolve();
    this.cachedSnapshot = null;
  }

  setExcludedPaths(excludedPaths) {
    this.excludedPaths = compileExcludePatterns(excludedPaths);
  }

  isExcluded(relativePath) {
    return matchesExcludedPath(relativePath, this.excludedPaths);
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
      const gitignoreRules = [];
      for (const file of await listFiles(
        root,
        "",
        (relativePath) => this.isExcluded(relativePath),
        [],
        gitignoreRules,
      )) {
        const key = this.snapshotPath(rootIndex, file.relativePath);
        seen.add(key);
        await this.updateFile(key, file.absolutePath, false);
      }
      this.gitignoreRules[rootIndex] = gitignoreRules;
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
      if (this.isExcluded(relativePath)) {
        this.removePath(keyPrefix);
        continue;
      }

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

      if (
        isGitignored(
          relativePath.split(path.sep).join("/"),
          this.gitignoreRules[rootIndex],
          fileStat.isDirectory(),
        )
      ) {
        this.removePath(keyPrefix);
        continue;
      }

      if (fileStat.isDirectory()) {
        const files = await listFiles(
          absolutePath,
          relativePath,
          (entryPath) => this.isExcluded(entryPath),
          this.gitignoreRules[rootIndex],
        );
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
          parts.some((part) => ignoredDirectories.has(part)) ||
          this.isExcluded(relativePath) ||
          isGitignored(
            relativePath.split(path.sep).join("/"),
            this.gitignoreRules[rootIndex],
            false,
          )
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
