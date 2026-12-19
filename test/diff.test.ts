import assert from "node:assert/strict";
import { test } from "node:test";
import { unifiedDiff } from "../src/diff.ts";

test("identical text has no diff", () => {
  assert.equal(unifiedDiff("SELECT 1;\n", "SELECT 1;\n", "a.sql", "a.sql"), "");
});

test("a missing final newline is shown, not silently dropped", () => {
  const diff = unifiedDiff("SELECT 1;", "SELECT 1;\n", "query.sql", "query.sql");
  assert.match(diff, /^-SELECT 1;$/m);
  assert.match(diff, /^\+SELECT 1;$/m);
  assert.match(diff, /^\\ No newline at end of file$/m);
});

test("a normal line change keeps three lines of context", () => {
  const oldText = ["one", "two", "three", "four", "five", "six", "seven"].join("\n") + "\n";
  const newText = ["one", "two", "three", "FOUR", "five", "six", "seven"].join("\n") + "\n";
  const diff = unifiedDiff(oldText, newText, "old.sql", "new.sql");
  assert.match(diff, /^--- a\/old\.sql$/m);
  assert.match(diff, /^\+\+\+ b\/new\.sql$/m);
  assert.match(diff, /^-four$/m);
  assert.match(diff, /^\+FOUR$/m);
  assert.match(diff, /^ two$/m);
  assert.match(diff, /^ five$/m);
  assert.match(diff, /^ six$/m);
});
