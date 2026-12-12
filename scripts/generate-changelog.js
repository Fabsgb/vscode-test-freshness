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

const fs = require("node:fs");
const { execFileSync } = require("node:child_process");
const path = require("node:path");

const generatedCommitPrefix = "chore(release): update changelog for ";

function git(repositoryRoot, ...args) {
  return execFileSync("git", args, {
    cwd: repositoryRoot,
    encoding: "utf8",
  }).trim();
}

function commitMessages(repositoryRoot, range) {
  const output = range
    ? git(repositoryRoot, "log", "--format=%B%x00", range)
    : git(repositoryRoot, "log", "--format=%B%x00");

  return output
    .split("\0")
    .map((message) => message.trim())
    .filter(
      (message) => message && !message.startsWith(generatedCommitPrefix),
    );
}

function formatChangelog(releases) {
  return [
    "# Changelog",
    "",
    ...releases.flatMap(({ version, messages }) => [
      `## ${version}`,
      "",
      ...(messages.length > 0
        ? messages.map((message) => {
            const [subject, ...body] = message.split("\n");
            return [
              `- ${subject}`,
              ...body.map((line) => (line ? `  ${line}` : "")),
            ].join("\n");
          })
        : ["- No commits in this release."]),
      "",
    ]),
  ].join("\n");
}

function generateChangelog(
  version = require("../package.json").version,
  repositoryRoot = path.join(__dirname, ".."),
) {
  const tags = git(repositoryRoot, "tag", "--list", "--sort=version:refname")
    .split("\n")
    .filter(Boolean);

  if (tags.includes(version)) {
    throw new Error(`Tag ${version} already exists.`);
  }

  const releases = [];
  let previousTag;

  for (const tag of tags) {
    const range = previousTag ? `${previousTag}..${tag}` : tag;
    releases.unshift({
      version: tag,
      messages: commitMessages(repositoryRoot, range),
    });
    previousTag = tag;
  }

  releases.unshift({
    version,
    messages: commitMessages(
      repositoryRoot,
      previousTag ? `${previousTag}..HEAD` : undefined,
    ),
  });

  fs.writeFileSync(
    path.join(repositoryRoot, "CHANGELOG.md"),
    formatChangelog(releases),
  );
}

if (require.main === module) {
  generateChangelog(process.argv[2]);
}

module.exports = { formatChangelog, generateChangelog };
