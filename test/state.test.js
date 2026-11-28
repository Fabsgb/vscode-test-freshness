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
const test = require("node:test");
const { TestFreshness } = require("../state");

test("starts untested and becomes current after a passing run", () => {
  const states = [];
  const freshness = new TestFreshness((state) => states.push(state));

  assert.equal(freshness.state, "notRun");
  freshness.start("snapshot-a");
  freshness.finish(true, "snapshot-a");

  assert.equal(freshness.state, "current");
  assert.deepEqual(states, ["running", "current"]);
});

test("restores a saved result and compares it with the current snapshot", () => {
  const freshness = new TestFreshness(() => {});
  freshness.restore("snapshot-a", "current");
  assert.equal(freshness.state, "notRun");

  freshness.update("snapshot-a");
  assert.equal(freshness.state, "current");

  freshness.update("snapshot-b");
  assert.equal(freshness.state, "stale");
});

test("results become stale when the workspace differs and current when restored", () => {
  const freshness = new TestFreshness(() => {});
  freshness.start("snapshot-a");
  freshness.finish(true, "snapshot-a");

  freshness.update("snapshot-b");
  assert.equal(freshness.state, "stale");

  freshness.update("snapshot-a");
  assert.equal(freshness.state, "current");
});

test("changes during a run are stale only if they remain after the run", () => {
  const freshness = new TestFreshness(() => {});
  freshness.start("snapshot-a");
  freshness.update("snapshot-b");
  assert.equal(freshness.state, "changedDuringRun");

  freshness.finish(true, "snapshot-b");
  assert.equal(freshness.state, "stale");

  freshness.update("snapshot-a");
  assert.equal(freshness.state, "current");
});

test("a failed result returns to failed when the tested snapshot is restored", () => {
  const freshness = new TestFreshness(() => {});
  freshness.start("snapshot-a");
  freshness.finish(false, "snapshot-a");

  assert.equal(freshness.state, "failed");
  freshness.update("snapshot-b");
  assert.equal(freshness.state, "stale");

  freshness.update("snapshot-a");
  assert.equal(freshness.state, "failed");
});

test("snapshot checks recover without losing the running state", () => {
  const freshness = new TestFreshness(() => {});
  freshness.start("snapshot-a");
  freshness.update(null);
  assert.equal(freshness.state, "checkFailed");

  freshness.update("snapshot-a");
  assert.equal(freshness.state, "running");

  freshness.finish(true, "snapshot-a");
  assert.equal(freshness.state, "current");
});

test("a failed final snapshot check does not claim the result is current", () => {
  const freshness = new TestFreshness(() => {});
  freshness.start("snapshot-a");
  freshness.finish(true, null);
  assert.equal(freshness.state, "checkFailed");

  freshness.update("snapshot-a");
  assert.equal(freshness.state, "current");
});
