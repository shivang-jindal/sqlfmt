import assert from "node:assert/strict";
import { test } from "node:test";
import { SqlTokenizeError } from "../src/tokens.ts";
import { tokenize } from "../src/tokenizer.ts";

const values = (sql: string): string[] => tokenize(sql).map((t) => t.value);
const kinds = (sql: string): string[] => tokenize(sql).map((t) => t.kind);

test("tokenizes a simple select and drops whitespace", () => {
  const tokens = tokenize("SELECT  a,\n\tb FROM t");
  assert.deepEqual(
    tokens.map((t) => t.value),
    ["SELECT", "a", ",", "b", "FROM", "t"],
  );
  assert.deepEqual(tokens[0], { kind: "word", value: "SELECT", line: 1, column: 1 });
  assert.equal(tokens[3]!.line, 2);
});

test("line comments run to end of line", () => {
  assert.deepEqual(values("a -- note here\nb"), ["a", "-- note here", "b"]);
  assert.deepEqual(kinds("-- x"), ["lineComment"]);
});

test("block comments, including nested ones", () => {
  assert.deepEqual(values("a /* one /* two */ three */ b"), ["a", "/* one /* two */ three */", "b"]);
});

test("strings keep doubled quotes", () => {
  assert.deepEqual(values("'it''s'"), ["'it''s'"]);
  assert.deepEqual(kinds("'x'"), ["string"]);
});

test("E-strings honour backslash escapes", () => {
  assert.deepEqual(values("E'it\\'s'"), ["E'it\\'s'"]);
});

test("quoted identifiers keep doubled quotes", () => {
  assert.deepEqual(values('"a""b"'), ['"a""b"']);
  assert.deepEqual(kinds('"a"'), ["ident"]);
});

test("backtick identifiers", () => {
  assert.deepEqual(values("`my table`"), ["`my table`"]);
});

test("bracket identifiers versus array indexes", () => {
  assert.deepEqual(values("SELECT [dbo].[Users]"), ["SELECT", "[dbo]", ".", "[Users]"]);
  assert.deepEqual(values("arr[1]"), ["arr", "[", "1", "]"]);
  assert.deepEqual(values("count([x])"), ["count", "(", "[x]", ")"]);
});

test("dollar-quoted strings, tagged and untagged", () => {
  assert.deepEqual(values("$$a; select$$"), ["$$a; select$$"]);
  assert.deepEqual(values("$fn$ x $y$ z $fn$"), ["$fn$ x $y$ z $fn$"]);
  assert.deepEqual(kinds("$$x$$"), ["dollarString"]);
});

test("placeholders: $1, ? and :name; casts stay operators", () => {
  assert.deepEqual(values("id = $1 and a = ? and b = :name"), ["id", "=", "$1", "and", "a", "=", "?", "and", "b", "=", ":name"]);
  assert.deepEqual(values("x::int"), ["x", "::", "int"]);
});

test("numbers: ints, floats, exponents, hex, binary", () => {
  assert.deepEqual(values("1 2.5 .5 1e10 1.5e-3 0xFF 0b101 1_000"), ["1", "2.5", ".5", "1e10", "1.5e-3", "0xFF", "0b101", "1_000"]);
  assert.deepEqual(kinds("42"), ["number"]);
});

test("multi-character operators win over single characters", () => {
  assert.deepEqual(values("a ->> b #> c || d <> e"), ["a", "->>", "b", "#>", "c", "||", "d", "<>", "e"]);
  assert.deepEqual(values("a <-> b #- c <=> d"), ["a", "<->", "b", "#-", "c", "<=>", "d"]);
});

test("combining marks stay part of a word", () => {
  const decomposed = "cafe\u0301";
  assert.deepEqual(values(decomposed), [decomposed]);
});

test("CRLF counts lines correctly", () => {
  const tokens = tokenize("a\r\nb");
  assert.equal(tokens[1]!.line, 2);
});

test("a UTF-8 BOM is treated as whitespace", () => {
  assert.deepEqual(tokenize("\uFEFFselect 1").map((t) => t.value), ["select", "1"]);
});

test("unterminated string reports line and column", () => {
  assert.throws(
    () => tokenize("select 'oops"),
    (error: unknown) =>
      error instanceof SqlTokenizeError && error.line === 1 && error.column === 8 && /unterminated string/.test(error.message),
  );
});

test("unterminated block comment throws", () => {
  assert.throws(() => tokenize("/* nope"), SqlTokenizeError);
});

test("unterminated dollar quote throws", () => {
  assert.throws(() => tokenize("$tag$ nope"), /unterminated dollar-quoted string/);
});

test("unterminated bracket identifier throws", () => {
  assert.throws(() => tokenize("SELECT [abc"), /unterminated bracket identifier/);
});
