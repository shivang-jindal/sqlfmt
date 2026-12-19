import { isKeyword } from "./keywords.ts";
import { SqlTokenizeError, type Token, type TokenKind } from "./tokens.ts";

// Longest match first so '->>' wins over '->' and '::' wins over ':'.
const MULTI_CHAR_OPERATORS: string[] = [
  "!~~*",
  "!~~",
  "~~*",
  "#>>",
  "->>",
  ">>=",
  "<<=",
  "<=>",
  "<->",
  "|&>",
  "&<|",
  "<<|",
  "|>>",
  "@-@",
  "@@@",
  "-|-",
  "#-",
  "&<",
  "&>",
  "::",
  ":=",
  "=>",
  "->",
  "#>",
  "@>",
  "<@",
  "&&",
  "||",
  "<=",
  ">=",
  "<>",
  "!=",
  "~~",
  "!~*",
  "~*",
  "|/",
  "||/",
  "<<",
  ">>",
  "^@",
  "@?",
  "@@",
].sort((a, b) => b.length - a.length);

const WORD_START = /[\p{L}_]/u;
const WORD_PART = /[\p{L}\p{N}\p{M}_$]/u;
const DIGIT = /[0-9]/;
const STRING_PREFIXES = new Set(["E", "e", "N", "n", "X", "x", "B", "b"]);
const WHITESPACE = new Set([" ", "\t", "\r", "\n", "\f", "\v", "\uFEFF"]);

/**
 * Split SQL text into tokens. Whitespace is dropped; comments, strings,
 * quoted identifiers, dollar-quoted bodies and placeholders each stay one
 * token so the formatter can never splice into them.
 * Throws SqlTokenizeError on unterminated strings, comments or quotes.
 */
export function tokenize(sql: string): Token[] {
  const tokens: Token[] = [];
  const n = sql.length;
  let i = 0;
  let line = 1;
  let column = 1;

  const advance = (count: number): void => {
    for (let k = 0; k < count; k += 1) {
      if (sql[i] === "\n") {
        line += 1;
        column = 1;
      } else {
        column += 1;
      }
      i += 1;
    }
  };

  const push = (kind: TokenKind, value: string, startLine: number, startColumn: number): void => {
    tokens.push({ kind, value, line: startLine, column: startColumn });
  };

  const lastToken = (): Token | null => (tokens.length > 0 ? tokens[tokens.length - 1]! : null);

  // Scan a delimited run starting at `start` (the opening quote). A doubled
  // closing quote is an escape and stays inside the token.
  const scanDelimited = (
    start: number,
    close: string,
    label: string,
    backslashEscapes: boolean,
    startLine: number,
    startColumn: number,
  ): number => {
    let end = start + 1;
    while (end < n) {
      const c = sql[end]!;
      if (backslashEscapes && c === "\\") {
        end += 2;
        continue;
      }
      if (c === close) {
        if (sql[end + 1] === close) {
          end += 2;
          continue;
        }
        return end + 1;
      }
      end += 1;
    }
    throw new SqlTokenizeError(`unterminated ${label}`, startLine, startColumn);
  };

  const scanBracketIdentifier = (start: number, startLine: number, startColumn: number): number => {
    let end = start + 1;
    while (end < n) {
      if (sql[end] === "]") {
        if (sql[end + 1] === "]") {
          end += 2;
          continue;
        }
        return end + 1;
      }
      end += 1;
    }
    throw new SqlTokenizeError("unterminated bracket identifier", startLine, startColumn);
  };

  while (i < n) {
    const ch = sql[i]!;
    const startLine = line;
    const startColumn = column;

    if (WHITESPACE.has(ch)) {
      advance(1);
      continue;
    }

    // -- line comment
    if (ch === "-" && sql[i + 1] === "-") {
      let end = i + 2;
      while (end < n && sql[end] !== "\n" && sql[end] !== "\r") end += 1;
      const value = sql.slice(i, end);
      advance(end - i);
      push("lineComment", value, startLine, startColumn);
      continue;
    }

    // /* block comment */ (Postgres allows nesting)
    if (ch === "/" && sql[i + 1] === "*") {
      let depth = 0;
      let end = i;
      while (end < n) {
        if (sql[end] === "/" && sql[end + 1] === "*") {
          depth += 1;
          end += 2;
          continue;
        }
        if (sql[end] === "*" && sql[end + 1] === "/") {
          depth -= 1;
          end += 2;
          if (depth === 0) break;
          continue;
        }
        end += 1;
      }
      if (depth !== 0) throw new SqlTokenizeError("unterminated block comment", startLine, startColumn);
      const value = sql.slice(i, end);
      advance(end - i);
      push("blockComment", value, startLine, startColumn);
      continue;
    }

    // 'string' with '' escapes
    if (ch === "'") {
      const end = scanDelimited(i, "'", "string", false, startLine, startColumn);
      const value = sql.slice(i, end);
      advance(end - i);
      push("string", value, startLine, startColumn);
      continue;
    }

    // "quoted identifier" with "" escapes
    if (ch === '"') {
      const end = scanDelimited(i, '"', "quoted identifier", false, startLine, startColumn);
      const value = sql.slice(i, end);
      advance(end - i);
      push("ident", value, startLine, startColumn);
      continue;
    }

    // `backtick identifier` with `` escapes
    if (ch === "`") {
      const end = scanDelimited(i, "`", "backtick identifier", false, startLine, startColumn);
      const value = sql.slice(i, end);
      advance(end - i);
      push("ident", value, startLine, startColumn);
      continue;
    }

    // [bracket identifier] (T-SQL) - only when it cannot be an array index.
    if (ch === "[") {
      const prev = lastToken();
      let treatAsIdentifier: boolean;
      if (prev === null) {
        treatAsIdentifier = true;
      } else if (prev.kind === "word") {
        treatAsIdentifier = isKeyword(prev.value);
      } else if (prev.kind === "operator") {
        treatAsIdentifier = true;
      } else if (prev.value === "(" || prev.value === "," || prev.value === "." || prev.value === ";" || prev.value === "=") {
        treatAsIdentifier = true;
      } else {
        treatAsIdentifier = false;
      }
      if (treatAsIdentifier) {
        const end = scanBracketIdentifier(i, startLine, startColumn);
        const value = sql.slice(i, end);
        advance(end - i);
        push("ident", value, startLine, startColumn);
      } else {
        advance(1);
        push("punctuation", "[", startLine, startColumn);
      }
      continue;
    }

    // $1 placeholder, $$dollar quoted$$ / $tag$...$tag$
    if (ch === "$") {
      if (DIGIT.test(sql[i + 1] ?? "")) {
        let end = i + 2;
        while (end < n && DIGIT.test(sql[end]!)) end += 1;
        const value = sql.slice(i, end);
        advance(end - i);
        push("placeholder", value, startLine, startColumn);
        continue;
      }
      let tagEnd = i + 1;
      while (tagEnd < n && /[A-Za-z0-9_]/.test(sql[tagEnd]!)) tagEnd += 1;
      if (sql[tagEnd] === "$") {
        const tag = sql.slice(i, tagEnd + 1);
        const close = sql.indexOf(tag, tagEnd + 1);
        if (close === -1) {
          throw new SqlTokenizeError(`unterminated dollar-quoted string ${tag}`, startLine, startColumn);
        }
        const end = close + tag.length;
        const value = sql.slice(i, end);
        advance(end - i);
        push("dollarString", value, startLine, startColumn);
        continue;
      }
      advance(1);
      push("operator", "$", startLine, startColumn);
      continue;
    }

    // ? placeholder (or a jsonb ?| ?& ?- operator)
    if (ch === "?") {
      const next = sql[i + 1];
      if (next === "|" || next === "&" || next === "-") {
        advance(2);
        push("operator", `?${next}`, startLine, startColumn);
      } else {
        advance(1);
        push("placeholder", "?", startLine, startColumn);
      }
      continue;
    }

    // :name placeholder, :: cast, := assignment
    if (ch === ":") {
      const next = sql[i + 1];
      if (next === ":") {
        advance(2);
        push("operator", "::", startLine, startColumn);
        continue;
      }
      if (next === "=") {
        advance(2);
        push("operator", ":=", startLine, startColumn);
        continue;
      }
      if (next !== undefined && WORD_START.test(next)) {
        let end = i + 2;
        while (end < n && WORD_PART.test(sql[end]!)) end += 1;
        const value = sql.slice(i, end);
        advance(end - i);
        push("placeholder", value, startLine, startColumn);
        continue;
      }
      advance(1);
      push("operator", ":", startLine, startColumn);
      continue;
    }

    // numbers: 42, 1_000, 3.14, .5, 1e-9, 0xFF, 0b101
    if (DIGIT.test(ch) || (ch === "." && DIGIT.test(sql[i + 1] ?? ""))) {
      let end: number;
      if (ch === "0" && (sql[i + 1] === "x" || sql[i + 1] === "X")) {
        end = i + 2;
        while (end < n && /[0-9a-fA-F_]/.test(sql[end]!)) end += 1;
      } else if (ch === "0" && (sql[i + 1] === "b" || sql[i + 1] === "B")) {
        end = i + 2;
        while (end < n && /[01_]/.test(sql[end]!)) end += 1;
      } else if (ch === ".") {
        end = i + 1;
        while (end < n && /[0-9_]/.test(sql[end]!)) end += 1;
      } else {
        end = i;
        while (end < n && /[0-9_]/.test(sql[end]!)) end += 1;
        // consume a fractional part, but leave '..' alone
        if (sql[end] === "." && sql[end + 1] !== ".") {
          end += 1;
          while (end < n && /[0-9_]/.test(sql[end]!)) end += 1;
        }
        if (sql[end] === "e" || sql[end] === "E") {
          let expEnd = end + 1;
          if (sql[expEnd] === "+" || sql[expEnd] === "-") expEnd += 1;
          if (expEnd < n && DIGIT.test(sql[expEnd]!)) {
            end = expEnd + 1;
            while (end < n && DIGIT.test(sql[end]!)) end += 1;
          }
        }
      }
      const value = sql.slice(i, end);
      advance(end - i);
      push("number", value, startLine, startColumn);
      continue;
    }

    // words, including E'...' / N'...' string prefixes
    if (WORD_START.test(ch)) {
      let end = i + 1;
      while (end < n && WORD_PART.test(sql[end]!)) end += 1;
      const word = sql.slice(i, end);
      if (end < n && sql[end] === "'" && STRING_PREFIXES.has(word)) {
        const backslashEscapes = word === "E" || word === "e";
        const strEnd = scanDelimited(end, "'", "string", backslashEscapes, startLine, startColumn);
        const value = sql.slice(i, strEnd);
        advance(strEnd - i);
        push("string", value, startLine, startColumn);
        continue;
      }
      advance(end - i);
      push("word", word, startLine, startColumn);
      continue;
    }

    // T-SQL #temp tables and @variables: only when a word prefix cannot be a
    // binary operator (i.e. not directly after an atom).
    if ((ch === "#" || ch === "@") && WORD_START.test(sql[i + 1] ?? "")) {
      const prev = lastToken();
      const canBePrefix =
        prev === null ||
        (prev.kind === "word" && isKeyword(prev.value)) ||
        prev.kind === "operator" ||
        prev.value === "(" ||
        prev.value === "," ||
        prev.value === "=" ||
        prev.value === ";";
      if (canBePrefix) {
        let end = i + 2;
        while (end < n && WORD_PART.test(sql[end]!)) end += 1;
        const value = sql.slice(i, end);
        advance(end - i);
        push("word", value, startLine, startColumn);
        continue;
      }
    }

    const multi = MULTI_CHAR_OPERATORS.find((op) => sql.startsWith(op, i));
    if (multi !== undefined) {
      advance(multi.length);
      push("operator", multi, startLine, startColumn);
      continue;
    }

    advance(1);
    const singleKind: TokenKind = ch === "(" || ch === ")" || ch === "," || ch === ";" || ch === "." || ch === "]" ? "punctuation" : "operator";
    push(singleKind, ch, startLine, startColumn);
  }

  return tokens;
}
