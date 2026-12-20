import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { runCli } from "../src/cli.ts";
import { captureIO } from "./helpers.ts";

const FIXTURES = fileURLToPath(new URL("./fixtures/", import.meta.url));
const MESSY = join(FIXTURES, "messy.sql");

test("--help prints usage and exits 0", async () => {
  const captured = captureIO();
  const code = await runCli(["--help"], captured.io);
  assert.equal(code, 0);
  assert.match(captured.out(), /Usage:\n {2}sqlfmt \[file\|-\] \[options\]/);
  assert.match(captured.out(), /--keyword-case/);
});

test("--version prints the version", async () => {
  const captured = captureIO();
  const code = await runCli(["--version"], captured.io, { version: "9.9.9" });
  assert.equal(code, 0);
  assert.equal(captured.out(), "sqlfmt 9.9.9\n");
});

test("unknown option exits 2 with a hint", async () => {
  const captured = captureIO();
  const code = await runCli(["--nope"], captured.io);
  assert.equal(code, 2);
  assert.match(captured.err(), /unknown option '--nope'/);
  assert.match(captured.err(), /--help/);
});

test("invalid --indent value exits 2", async () => {
  const captured = captureIO();
  const code = await runCli(["--indent", "3"], captured.io);
  assert.equal(code, 2);
  assert.match(captured.err(), /--indent must be 2, 4 or tab/);
});

test("invalid --max-width value exits 2", async () => {
  const captured = captureIO();
  const code = await runCli(["--max-width", "abc"], captured.io);
  assert.equal(code, 2);
  assert.match(captured.err(), /--max-width must be a positive integer/);
});

test("missing option value exits 2", async () => {
  const captured = captureIO();
  const code = await runCli(["--keyword-case"], captured.io);
  assert.equal(code, 2);
  assert.match(captured.err(), /needs a value/);
});

test("extra positional argument exits 2", async () => {
  const captured = captureIO();
  const code = await runCli(["a.sql", "b.sql"], captured.io);
  assert.equal(code, 2);
  assert.match(captured.err(), /unexpected extra argument 'b.sql'/);
});

test("formats stdin when no file is given", async () => {
  const captured = captureIO("select 1;");
  const code = await runCli([], captured.io);
  assert.equal(code, 0);
  assert.equal(captured.out(), "SELECT 1;\n");
});

test("formats a file argument", async () => {
  const captured = captureIO();
  const code = await runCli([MESSY], captured.io);
  assert.equal(code, 0);
  assert.ok(captured.out().length > 0);
});

test("unreadable file exits 2", async () => {
  const captured = captureIO();
  const code = await runCli([join(FIXTURES, "does-not-exist.sql")], captured.io);
  assert.equal(code, 2);
  assert.match(captured.err(), /cannot read/);
});

test("--check on unformatted input exits 1", async () => {
  const captured = captureIO("select 1;");
  const code = await runCli(["--check"], captured.io);
  assert.equal(code, 1);
  assert.equal(captured.out(), "");
  assert.match(captured.err(), /<stdin> is not formatted/);
});

test("--check on formatted input exits 0", async () => {
  const captured = captureIO("SELECT 1;\n");
  const code = await runCli(["--check"], captured.io);
  assert.equal(code, 0);
  assert.equal(captured.err(), "");
});

test("--write rewrites a changed file and leaves a formatted one alone", async () => {
  const writes: Array<{ path: string; text: string }> = [];
  const captured = captureIO();
  const code = await runCli(["query.sql", "--write"], captured.io, {
    readFile: sqlOnly("select 1;"),
    writeFile: (path, text) => writes.push({ path, text }),
  });
  assert.equal(code, 0);
  assert.equal(captured.out(), "");
  assert.deepEqual(writes, [{ path: "query.sql", text: "SELECT 1;\n" }]);

  const secondWrites: string[] = [];
  const second = captureIO();
  const secondCode = await runCli(["query.sql", "--write"], second.io, {
    readFile: sqlOnly("SELECT 1;\n"),
    writeFile: (_path, text) => secondWrites.push(text),
  });
  assert.equal(secondCode, 0);
  assert.deepEqual(secondWrites, []);
});

test("--write rejects stdin and other output modes", async () => {
  const stdin = captureIO("select 1;");
  assert.equal(await runCli(["--write"], stdin.io), 2);
  assert.match(stdin.err(), /cannot rewrite stdin/);

  const conflict = captureIO();
  assert.equal(await runCli(["query.sql", "--write", "--check"], conflict.io), 2);
  assert.match(conflict.err(), /cannot be combined/);
});

test("--diff prints a unified diff and exits 1 on changes", async () => {
  const captured = captureIO("select 1;");
  const code = await runCli(["--diff"], captured.io);
  assert.equal(code, 1);
  const diff = captured.out();
  assert.match(diff, /^--- a\/<stdin>\n\+\+\+ b\/<stdin>\n@@ /);
  assert.match(diff, /\n-select 1;/);
  assert.match(diff, /\n\+SELECT 1;/);
});

test("--diff exits 0 and prints nothing when already formatted", async () => {
  const captured = captureIO("SELECT 1;\n");
  const code = await runCli(["--diff"], captured.io);
  assert.equal(code, 0);
  assert.equal(captured.out(), "");
});

test("--indent=4 inline value is honoured", async () => {
  const captured = captureIO("select a from (select 1) x;");
  const code = await runCli(["-", "--indent=4"], captured.io);
  assert.equal(code, 0);
  assert.match(captured.out(), /\n {4}SELECT 1/);
});

test("-- ends option parsing", async () => {
  const captured = captureIO();
  const code = await runCli(["--", MESSY], captured.io);
  assert.equal(code, 0);
  assert.ok(captured.out().length > 0);
});

test("tokenizer errors exit 2 with the position", async () => {
  const captured = captureIO("select 'oops");
  const code = await runCli([], captured.io);
  assert.equal(code, 2);
  assert.match(captured.err(), /cannot format <stdin>: unterminated string \(line 1, column 8\)/);
});

/** Deterministic readFile backed by an in-memory map; unknown paths are ENOENT. */
function fakeFs(files: Record<string, string>): (path: string) => string {
  return (path: string) => {
    if (Object.hasOwn(files, path)) return files[path]!;
    const error = new Error(`ENOENT: no such file or directory, open '${path}'`) as NodeJS.ErrnoException;
    error.code = "ENOENT";
    throw error;
  };
}

/** readFile for tests that only care about SQL: config lookups are ENOENT. */
function sqlOnly(sql: string): (path: string) => string {
  return (path: string) => {
    if (path.endsWith(".sqlfmtrc.json")) {
      const error = new Error(`ENOENT: no such file or directory, open '${path}'`) as NodeJS.ErrnoException;
      error.code = "ENOENT";
      throw error;
    }
    return sql;
  };
}

const PROJECT = resolve("/virtual/project");

test("config file supplies defaults for stdin", async () => {
  const captured = captureIO("select a from (select 1) x;");
  const code = await runCli([], captured.io, {
    cwd: PROJECT,
    readFile: fakeFs({ [join(PROJECT, ".sqlfmtrc.json")]: '{"indent":4,"keywordCase":"lower"}' }),
  });
  assert.equal(code, 0);
  assert.match(captured.out(), /\n {4}select 1/);
  assert.match(captured.out(), /^select a\n/i);
});

test("command-line flags win over the config file", async () => {
  const captured = captureIO("select a from (select 1) x;");
  const code = await runCli(["--indent", "2", "--keyword-case", "upper"], captured.io, {
    cwd: PROJECT,
    readFile: fakeFs({ [join(PROJECT, ".sqlfmtrc.json")]: '{"indent":4,"keywordCase":"lower"}' }),
  });
  assert.equal(code, 0);
  assert.match(captured.out(), /\n {2}SELECT 1/);
  assert.match(captured.out(), /^SELECT a/);
});

test("config is searched from the input file's directory upward", async () => {
  const file = join(PROJECT, "src", "query.sql");
  const captured = captureIO();
  const code = await runCli([file], captured.io, {
    readFile: fakeFs({
      [file]: "select a from (select 1) x;",
      [join(PROJECT, ".sqlfmtrc.json")]: '{"indent":"tab"}',
      [join(PROJECT, "src", ".sqlfmtrc.json")]: '{"indent":4}',
    }),
  });
  assert.equal(code, 0);
  assert.match(captured.out(), /\n {4}SELECT 1/);
});

test("--config points at one explicit file", async () => {
  const config = resolve("/elsewhere/sqlfmt.json");
  const captured = captureIO("select a from (select 1) x;");
  const code = await runCli(["--config", config], captured.io, {
    cwd: PROJECT,
    readFile: fakeFs({
      [config]: '{"listStyle":"stacked","maxWidth":20}',
      [join(PROJECT, ".sqlfmtrc.json")]: '{"indent":4}',
    }),
  });
  assert.equal(code, 0);
  assert.match(captured.out(), /\n {2}SELECT 1/);
});

test("invalid or missing config exits 2", async () => {
  const invalid = captureIO("select 1;");
  assert.equal(
    await runCli([], invalid.io, { cwd: PROJECT, readFile: fakeFs({ [join(PROJECT, ".sqlfmtrc.json")]: '{"indent":3}' }) }),
    2,
  );
  assert.match(invalid.err(), /"indent" must be 2, 4 or "tab"/);
  assert.match(invalid.err(), /--help/);

  const missing = captureIO("select 1;");
  assert.equal(await runCli(["--config", join(PROJECT, "nope.json")], missing.io, { readFile: fakeFs({}) }), 2);
  assert.match(missing.err(), /cannot read config/);
});

test("--check honours config formatting", async () => {
  const readFile = fakeFs({ [join(PROJECT, ".sqlfmtrc.json")]: '{"indent":4}' });
  const input = "select a from (select b from (select c from t)) where x = 1;";
  const formatted = captureIO(input);
  assert.equal(await runCli([], formatted.io, { cwd: PROJECT, readFile }), 0);

  const check = captureIO(formatted.out());
  assert.equal(await runCli(["--check"], check.io, { cwd: PROJECT, readFile }), 0, check.err());

  const defaultCheck = captureIO(formatted.out());
  assert.equal(await runCli(["--check"], defaultCheck.io, { cwd: PROJECT, readFile: fakeFs({}) }), 1);
});
