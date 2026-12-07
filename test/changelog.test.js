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
const { test } = require("node:test");
const { formatChangelog } = require("../scripts/generate-changelog");

test("formats commit messages under their release versions", () => {
  assert.equal(
    formatChangelog([
      {
        version: "0.2.0",
        messages: ["Add a feature\nIncludes its details.", "Fix a bug"],
      },
      { version: "0.1.0", messages: ["Initial release"] },
    ]),
    [
      "# Changelog",
      "",
      "## 0.2.0",
      "",
      "- Add a feature",
      "  Includes its details.",
      "- Fix a bug",
      "",
      "## 0.1.0",
      "",
      "- Initial release",
      "",
    ].join("\n"),
  );
});

test("handles a release with no commit messages", () => {
  assert.match(
    formatChangelog([{ version: "0.2.0", messages: [] }]),
    /- No commits in this release\./,
  );
});
