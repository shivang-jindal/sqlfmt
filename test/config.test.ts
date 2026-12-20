import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { CONFIG_FILENAME, findConfig, loadConfigFile, parseConfig } from "../src/config.ts";

const ROOT = resolve("/virtual/project");

/** Deterministic readFile backed by an in-memory map; unknown paths are ENOENT. */
function fakeFs(files: Record<string, string>): (path: string) => string {
  return (path: string) => {
    if (Object.hasOwn(files, path)) return files[path]!;
    const error = new Error(`ENOENT: no such file or directory, open '${path}'`) as NodeJS.ErrnoException;
    error.code = "ENOENT";
    throw error;
  };
}

test("parseConfig reads every supported key", () => {
  assert.deepEqual(parseConfig('{"indent":4,"keywordCase":"lower","maxWidth":80,"listStyle":"stacked"}', "cfg"), {
    indent: "4",
    keywordCase: "lower",
    maxWidth: 80,
    listStyle: "stacked",
  });
});

test("parseConfig accepts indent 2, 4 and tab", () => {
  assert.equal(parseConfig('{"indent":2}', "cfg").indent, "2");
  assert.equal(parseConfig('{"indent":4}', "cfg").indent, "4");
  assert.equal(parseConfig('{"indent":"tab"}', "cfg").indent, "tab");
});

test("parseConfig rejects invalid documents with the file name", () => {
  const cases: Array<[string, RegExp]> = [
    ["{ nope", /'cfg' is not valid JSON/],
    ["[]", /'cfg' must contain a JSON object/],
    ["null", /'cfg' must contain a JSON object/],
    ['{"wat":1}', /unknown key "wat"; expected indent, keywordCase, maxWidth, listStyle/],
    ['{"indent":3}', /"indent" must be 2, 4 or "tab"/],
    ['{"indent":"\\t"}', /"indent" must be 2, 4 or "tab"/],
    ['{"keywordCase":"UPPER"}', /"keywordCase" must be "upper", "lower" or "keep"/],
    ['{"maxWidth":0}', /"maxWidth" must be a positive integer/],
    ['{"maxWidth":"80"}', /"maxWidth" must be a positive integer/],
    ['{"maxWidth":1.5}', /"maxWidth" must be a positive integer/],
    ['{"listStyle":"one-line"}', /"listStyle" must be "auto", "stacked" or "inline"/],
  ];
  for (const [raw, expected] of cases) {
    assert.throws(() => parseConfig(raw, "cfg"), expected, raw);
  }
});

test("findConfig walks up from the start directory to the nearest config", () => {
  const readFile = fakeFs({
    [join(ROOT, CONFIG_FILENAME)]: '{"indent":4}',
    [join(ROOT, "packages", "app", CONFIG_FILENAME)]: '{"indent":"tab"}',
  });
  const found = findConfig(join(ROOT, "packages", "app", "src"), readFile);
  assert.equal(found?.file, join(ROOT, "packages", "app", CONFIG_FILENAME));
  assert.deepEqual(found?.config, { indent: "tab" });
});

test("findConfig returns null when no config exists", () => {
  assert.equal(findConfig(ROOT, fakeFs({})), null);
});

test("findConfig does not skip an invalid config for a valid one higher up", () => {
  const readFile = fakeFs({
    [join(ROOT, CONFIG_FILENAME)]: '{"indent":4}',
    [join(ROOT, "src", CONFIG_FILENAME)]: "{ broken",
  });
  assert.throws(() => findConfig(join(ROOT, "src"), readFile), /is not valid JSON/);
});

test("findConfig reports non-ENOENT read errors", () => {
  const readFile = (path: string): string => {
    const error = new Error("EACCES: permission denied") as NodeJS.ErrnoException;
    error.code = "EACCES";
    throw error;
  };
  assert.throws(() => findConfig(ROOT, readFile), /cannot read config/);
});

test("loadConfigFile reads one explicit path and reports a missing file", () => {
  const file = join(ROOT, ".sqlfmtrc.json");
  assert.deepEqual(loadConfigFile(file, fakeFs({ [file]: '{"maxWidth":60}' })).config, { maxWidth: 60 });
  assert.throws(() => loadConfigFile(file, fakeFs({})), /cannot read config/);
});
