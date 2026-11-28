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

class TestFreshness {
  constructor(onChange) {
    this.onChange = onChange;
    this.snapshot = null;
    this.result = null;
    this.running = false;
    this.state = "notRun";
  }

  update(snapshot) {
    if (snapshot === null) {
      this.setState("checkFailed");
    } else if (this.running) {
      this.setState(snapshot === this.snapshot ? "running" : "changedDuringRun");
    } else if (this.result === null) {
      this.setState("notRun");
    } else {
      this.setState(snapshot === this.snapshot ? this.result : "stale");
    }
  }

  start(snapshot) {
    this.snapshot = snapshot;
    this.result = null;
    this.running = true;
    this.setState("running");
  }

  restore(snapshot, result) {
    this.snapshot = snapshot;
    this.result = result;
    this.running = false;
    this.setState("notRun");
  }

  finish(passed, snapshot) {
    this.result = passed ? "current" : "failed";
    this.running = false;
    if (snapshot === null) {
      this.setState("checkFailed");
    } else if (snapshot !== this.snapshot) {
      this.setState("stale");
    } else {
      this.setState(this.result);
    }
  }

  setState(state) {
    this.state = state;
    this.onChange(state);
  }
}

module.exports = { TestFreshness };
