import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { format, type FormatOptions } from "../src/formatter.ts";
import { tokenize } from "../src/tokenizer.ts";
import { assertTokensPreserved } from "./helpers.ts";

const FIXTURES = fileURLToPath(new URL("./fixtures/", import.meta.url));
const fixtureFiles = readdirSync(FIXTURES).filter((name) => name.endsWith(".sql"));

test("formats a simple SELECT", () => {
  assert.equal(format("select a, b from t where a = 1;"), "SELECT a, b\nFROM t\nWHERE a = 1;\n");
});

test("formats INSERT with a column list", () => {
  assert.equal(
    format("insert into users (name, email) values ('a', 'b'), ('c', 'd');"),
    "INSERT INTO users(name, email)\nVALUES ('a', 'b'), ('c', 'd');\n",
  );
});

test("formats UPDATE with a SET list", () => {
  assert.equal(
    format("update users set name = 'x', updated_at = now() where id = $1;"),
    "UPDATE users\nSET name = 'x', updated_at = now()\nWHERE id = $1;\n",
  );
});

test("formats DELETE with RETURNING", () => {
  assert.equal(format("delete from users where id = 1 returning id, name;"), "DELETE FROM users\nWHERE id = 1\nRETURNING id, name;\n");
});

test("formats UNION ALL and UNION", () => {
  assert.equal(format("select 1 union all select 2 union select 3;"), "SELECT 1\nUNION ALL\nSELECT 2\nUNION\nSELECT 3;\n");
});

test("formats a WITH clause with stacked CTEs", () => {
  const sql =
    "with recent as (select * from orders where created_at > now() - interval '7 days'), active as (select * from users where active = true) select * from recent join active on recent.user_id = active.id;";
  assert.equal(
    format(sql),
    [
      "WITH",
      "  recent AS (",
      "    SELECT *",
      "    FROM orders",
      "    WHERE created_at > now() - INTERVAL '7 days'",
      "  ),",
      "  active AS (",
      "    SELECT *",
      "    FROM users",
      "    WHERE active = TRUE",
      "  )",
      "SELECT *",
      "FROM recent",
      "JOIN active",
      "  ON recent.user_id = active.id;",
      "",
    ].join("\n"),
  );
});

test("indents subqueries inside a clause", () => {
  assert.equal(
    format("select * from users where id in (select user_id from orders where total > 100);"),
    ["SELECT *", "FROM users", "WHERE id IN (", "  SELECT user_id", "  FROM orders", "  WHERE total > 100", ");", ""].join("\n"),
  );
});

test("indents ON under its JOIN", () => {
  const sql = "select u.id from users u join orders o on o.user_id = u.id left outer join items i on i.order_id = o.id where u.active;";
  assert.equal(
    format(sql),
    [
      "SELECT u.id",
      "FROM users u",
      "JOIN orders o",
      "  ON o.user_id = u.id",
      "LEFT OUTER JOIN items i",
      "  ON i.order_id = o.id",
      "WHERE u.active;",
      "",
    ].join("\n"),
  );
});

test("keeps comments attached to the following token", () => {
  const sql = "-- top\nselect a, -- first\n b /* inline */ from t; -- trailing";
  assert.equal(
    format(sql),
    ["-- top", "SELECT a, -- first", "  b /* inline */", "FROM t;", "", "-- trailing", ""].join("\n"),
  );
});

test("leaves strings with keywords inside untouched", () => {
  assert.equal(
    format("select 'select from where' as s, \"from\" as q from t;"),
    "SELECT 'select from where' AS s, \"from\" AS q\nFROM t;\n",
  );
});

test("leaves dollar-quoted bodies untouched", () => {
  const sql = "select $$ select * from x; -- not a comment $$ as body, $t$from$t$ as tagged;";
  assert.equal(format(sql), "SELECT $$ select * from x; -- not a comment $$ AS body, $t$from$t$ AS tagged;\n");
});

test("--keyword-case lower lowercases keywords only", () => {
  assert.equal(format("SELECT A, b FROM T WHERE x IS NULL;", { keywordCase: "lower" }), "select A, b\nfrom T\nwhere x is null;\n");
});

test("--keyword-case keep preserves keyword case", () => {
  assert.equal(format("select a From t;", { keywordCase: "keep" }), "select a\nFrom t;\n");
});

test("--indent 4 indents nested subqueries by four spaces", () => {
  assert.equal(format("select a from (select b from t) x;", { indent: "    " }), "SELECT a\nFROM (\n    SELECT b\n    FROM t\n) x;\n");
});

test("--indent tab indents with tabs", () => {
  assert.equal(format("select * from (select 1) t;", { indent: "\t" }), "SELECT *\nFROM (\n\tSELECT 1\n) t;\n");
});

test("stacks comma lists that exceed --max-width", () => {
  assert.equal(format("select id, name, email from users;", { maxWidth: 20 }), "SELECT\n  id,\n  name,\n  email\nFROM users;\n");
});

test("--list-style stacked forces one item per line", () => {
  assert.equal(format("select a, b from t;", { listStyle: "stacked" }), "SELECT\n  a,\n  b\nFROM t;\n");
});

test("--list-style inline keeps a long list on one line", () => {
  assert.equal(format("select aaa, bbb, ccc from t;", { maxWidth: 10, listStyle: "inline" }), "SELECT aaa, bbb, ccc\nFROM t;\n");
});

test("keeps placeholders and casts intact", () => {
  assert.equal(format("select $1, ?, :name, x::int from t;"), "SELECT $1, ?, :name, x::int\nFROM t;\n");
});

test("normalizes CRLF input to LF", () => {
  assert.equal(format("select a\r\nfrom t;\r\n"), "SELECT a\nFROM t;\n");
});

test("empty and whitespace-only input format to nothing", () => {
  assert.equal(format(""), "");
  assert.equal(format("  \n\t\r\n"), "");
});

test("separates statements with one blank line", () => {
  assert.equal(format("select 1; select 2;"), "SELECT 1;\n\nSELECT 2;\n");
});

const optionSets: Array<[string, Partial<FormatOptions>]> = [
  ["defaults", {}],
  ["keep case", { keywordCase: "keep" }],
  ["narrow", { maxWidth: 30 }],
  ["tab indent", { indent: "\t" }],
  ["stacked", { listStyle: "stacked" }],
];

for (const fixture of fixtureFiles) {
  for (const [label, options] of optionSets) {
    test(`idempotent: ${fixture} (${label})`, () => {
      const input = readFileSync(join(FIXTURES, fixture), "utf8");
      const once = format(input, options);
      assert.equal(format(once, options), once);
    });

    test(`tokens preserved: ${fixture} (${label})`, () => {
      const input = readFileSync(join(FIXTURES, fixture), "utf8");
      const output = format(input, options);
      assertTokensPreserved(tokenize(input), tokenize(output));
    });
  }
}
