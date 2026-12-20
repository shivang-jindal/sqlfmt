# sqlfmt

Format SQL from the command line. Zero runtime dependencies, Node 24+, TypeScript run directly by Node with no build step.

It replaces the paid SQL formatter in your editor or CI: one command, deterministic layout, and a `--check` mode that fails a build when a file is not formatted.

## Install

```sh
npm install -g sqlfmt
```

Or from a checkout, no install needed:

```sh
node src/cli.ts --help
```

## Usage

```
sqlfmt [file|-] [options]

Options:
  --indent 2|4|tab        Indent width (default: 2)
  --keyword-case MODE     upper | lower | keep (default: upper)
  --max-width N           Max line width before comma lists stack (default: 100)
  --list-style STYLE      auto | stacked | inline (default: auto)
  --config PATH           Read settings from PATH instead of searching
  --check                 Exit 1 when the input is not already formatted
  --diff                  Print a unified diff instead of the formatted SQL
  --write                 Rewrite the input file in place (needs a file, not stdin)
  --completions SHELL     Print a completion script: bash | zsh | fish | pwsh
  -h, --help              Show this help
  -v, --version           Show the version
```

Reads from a file or standard input (`-`), writes to standard output.

### Examples

```sql
select u.id, u.name, count(o.id) as orders from users u left join orders o on o.user_id = u.id where u.active and u.created_at > now() - interval '30 days' group by u.id, u.name having count(o.id) > 0 order by orders desc limit 20;
```

becomes

```sql
SELECT u.id, u.name, count(o.id) AS orders
FROM users u
LEFT JOIN orders o
  ON o.user_id = u.id
WHERE u.active AND u.created_at > now() - INTERVAL '30 days'
GROUP BY u.id, u.name
HAVING count(o.id) > 0
ORDER BY orders DESC
LIMIT 20;
```

Narrow screens (`--max-width 40`) stack comma lists:

```sql
SELECT
  id,
  email,
  created_at,
  last_seen_at,
  plan
FROM users
WHERE tenant_id = $1
ORDER BY created_at DESC;
```

CI mode:

```sh
sqlfmt query.sql --check    # exit 1 if query.sql is not formatted
sqlfmt query.sql --diff     # print a unified diff, exit 1 on changes
sqlfmt query.sql --write    # format the file in place
```

Exit codes: `0` success, `1` `--check`/`--diff` found changes, `2` usage or input error.

## Config file

Per-project settings live in `.sqlfmtrc.json`. It is searched from the input file's directory upward to the filesystem root (from the current directory when reading stdin), or read from an explicit `--config PATH`. Only these keys are allowed:

```json
{
  "indent": 4,
  "keywordCase": "upper",
  "maxWidth": 100,
  "listStyle": "auto"
}
```

- `indent`: `2`, `4` or `"tab"`.
- `keywordCase`: `"upper"`, `"lower"` or `"keep"`.
- `maxWidth`: a positive integer.
- `listStyle`: `"auto"`, `"stacked"` or `"inline"`.

**Precedence, highest first: command-line flags, then the config file, then built-in defaults.** So `sqlfmt query.sql --indent 2` uses 2 even when the project config says 4. The nearest config wins; a malformed or unreadable config is an error (exit 2) rather than being silently skipped.

## Shell completions

```sh
sqlfmt --completions bash > /etc/bash_completion.d/sqlfmt
sqlfmt --completions zsh  > "${fpath[1]}/_sqlfmt"
sqlfmt --completions fish > ~/.config/fish/completions/sqlfmt.fish
sqlfmt --completions pwsh | Out-String | Invoke-Expression   # or append to $PROFILE
```

The scripts complete every option, the fixed value sets (`--indent`, `--keyword-case`, `--list-style`, `--completions`) and SQL file paths.

## Guarantees

- **Token preserving.** Formatting only changes whitespace and keyword case. `tokenize(input)` and `tokenize(output)` yield the same tokens (same kinds, same values modulo keyword case).
- **Idempotent.** `format(format(x)) === format(x)`, tested over every fixture with several option sets.
- **Opaque atoms stay opaque.** Strings (`'...'` with `''` escapes, `E'...'`), quoted identifiers (`"..."`, `` `...` ``, `[...]`), dollar-quoted bodies (`$$...$$`, `$tag$...$tag$`), comments and placeholders are single tokens. Keywords inside them are never touched.
- **Comments are kept**, attached to the token that follows them.

## What it does not do

- No word wrapping of long expressions. `--max-width` only decides whether a comma list stacks; a 300-character `WHERE` condition stays on one line.
- No semantic validation. Malformed SQL (unbalanced parentheses, stray text) is formatted, not rejected. Only unterminated strings, comments, dollar quotes and quoted identifiers are errors.
- Bracket quoting is heuristic: `[x]` is a T-SQL identifier in identifier position and an array index directly after an atom (`arr[1]`).
- Dialects share one tokenizer (Postgres, MySQL, SQLite, SQL Server surface syntax); nothing dialect-specific is validated.
- It formats to stdout unless `--write` is given; `--write` needs a real file, not stdin.
- Output line endings are LF. Multi-line tokens (dollar-quoted bodies, block comments) are preserved byte for byte, including any CRLF inside them.
- Keyword casing applies to a fixed keyword list; an unquoted column named like a keyword (`date`) is cased too. Use `--keyword-case keep` to opt out.

## Layout

```
src/cli.ts         argument parsing, config resolution, IO, exit codes
src/config.ts      .sqlfmtrc.json discovery, validation and precedence
src/completions.ts bash/zsh/fish/pwsh completion scripts
src/tokenizer.ts   hand-written SQL tokenizer
src/tokens.ts      token types and SqlTokenizeError
src/keywords.ts    keyword set used for casing
src/formatter.ts   clause-per-line layout engine
src/diff.ts        unified diff for --diff
test/              node:test suites and SQL fixtures
```

## Development

```sh
node --test
```

Node's type stripping runs the `.ts` sources directly; there is nothing to build.

## License

MIT
