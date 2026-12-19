import assert from "node:assert/strict";
import { join } from "node:path";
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
    readFile: () => "select 1;",
    writeFile: (path, text) => writes.push({ path, text }),
  });
  assert.equal(code, 0);
  assert.equal(captured.out(), "");
  assert.deepEqual(writes, [{ path: "query.sql", text: "SELECT 1;\n" }]);

  const secondWrites: string[] = [];
  const second = captureIO();
  const secondCode = await runCli(["query.sql", "--write"], second.io, {
    readFile: () => "SELECT 1;\n",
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
