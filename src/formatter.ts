import { isKeyword } from "./keywords.ts";
import { tokenize } from "./tokenizer.ts";
import { isComment, type Token } from "./tokens.ts";

export type KeywordCase = "upper" | "lower" | "keep";
export type ListStyle = "auto" | "stacked" | "inline";

export interface FormatOptions {
  /** One indent level, e.g. "  ", "    " or "\t". */
  indent: string;
  keywordCase: KeywordCase;
  /** Lists longer than this when rendered inline get stacked one item per line. */
  maxWidth: number;
  listStyle: ListStyle;
}

export const DEFAULT_FORMAT_OPTIONS: FormatOptions = {
  indent: "  ",
  keywordCase: "upper",
  maxWidth: 100,
  listStyle: "auto",
};

/** Format SQL text. Throws SqlTokenizeError on unterminated tokens. */
export function format(sql: string, options: Partial<FormatOptions> = {}): string {
  return formatTokens(tokenize(sql), { ...DEFAULT_FORMAT_OPTIONS, ...options });
}

interface ClauseState {
  indent: number;
  /** contexts.length when the clause opened, so commas of nested groups are ignored. */
  depth: number;
  listInline: boolean;
  listStacked: boolean;
  isJoin: boolean;
}

interface ParenContext {
  openIndent: number;
  contentIndent: number;
  multiline: boolean;
  clause: ClauseState | null;
}

interface ClauseMatch {
  words: string[];
  length: number;
}

// Longest patterns first: 'LEFT OUTER JOIN' must win over 'LEFT JOIN'.
const CLAUSE_PATTERNS: string[][] = [
  ["LEFT", "OUTER", "JOIN"],
  ["RIGHT", "OUTER", "JOIN"],
  ["FULL", "OUTER", "JOIN"],
  ["LEFT", "JOIN"],
  ["RIGHT", "JOIN"],
  ["FULL", "JOIN"],
  ["INNER", "JOIN"],
  ["CROSS", "JOIN"],
  ["NATURAL", "JOIN"],
  ["GROUP", "BY"],
  ["ORDER", "BY"],
  ["UNION", "ALL"],
  ["INSERT", "INTO"],
  ["DELETE", "FROM"],
  ["JOIN"],
  ["SELECT"],
  ["FROM"],
  ["WHERE"],
  ["HAVING"],
  ["LIMIT"],
  ["OFFSET"],
  ["UNION"],
  ["INTERSECT"],
  ["EXCEPT"],
  ["VALUES"],
  ["UPDATE"],
  ["SET"],
  ["RETURNING"],
  ["WITH"],
  ["ON"],
  ["WINDOW"],
];

// Clauses whose body is a comma list that may stack. Everything else keeps its
// body on the clause line (WHERE conditions are not wrapped, see README).
const LIST_CLAUSES = new Set(["SELECT", "FROM", "GROUP", "ORDER", "SET", "VALUES", "WITH", "RETURNING"]);

const SUBQUERY_STARTERS = new Set(["SELECT", "WITH", "INSERT", "UPDATE", "DELETE", "VALUES", "TABLE"]);

function matchClause(tokens: Token[], index: number): ClauseMatch | null {
  const first = tokens[index];
  if (first === undefined || first.kind !== "word") return null;
  for (const pattern of CLAUSE_PATTERNS) {
    let matched = true;
    for (let k = 0; k < pattern.length; k += 1) {
      const token = tokens[index + k];
      if (token === undefined || token.kind !== "word" || token.value.toUpperCase() !== pattern[k]) {
        matched = false;
        break;
      }
    }
    if (matched) return { words: pattern, length: pattern.length };
  }
  return null;
}

function isUnarySignContext(token: Token | null): boolean {
  if (token === null) return true;
  if (token.value === "(" || token.value === "," || token.value === "[" || token.value === "=") return true;
  if (token.kind === "operator") return true;
  if (token.kind === "word" && isKeyword(token.value)) return true;
  return false;
}

function needsSpace(prev: Token | null, cur: Token, prevPrev: Token | null): boolean {
  if (prev === null) return false;
  const p = prev.value;
  const c = cur.value;

  if (c === "," || c === ";" || c === ")" || c === "]" || c === ".") return false;
  if (p === "(" || p === "[" || p === ".") return false;
  if (c === "::" || p === "::") return false;
  if (c === "[") return false;

  if (c === "(") {
    if (prev.kind === "word") return isKeyword(p);
    if (prev.kind === "ident" || prev.kind === "number" || prev.kind === "string" || prev.kind === "placeholder") return false;
    if (p === ")" || p === "]") return false;
    return true;
  }

  if (cur.kind === "operator" || prev.kind === "operator") {
    if ((p === "-" || p === "+") && isUnarySignContext(prevPrev)) return false;
    return true;
  }

  return true;
}

interface ListMeasure {
  /** Approximate rendered width: token lengths plus the spaces the emitter inserts. */
  length: number;
  /** Whether the body has a comma at its own level, i.e. is a list at all. */
  hasComma: boolean;
}

function measureList(tokens: Token[], start: number): ListMeasure {
  let length = 0;
  let hasComma = false;
  let depth = 0;
  let prev: Token | null = null;
  let prevPrev: Token | null = null;
  for (let j = start; j < tokens.length; j += 1) {
    const token = tokens[j]!;
    if (depth === 0) {
      if (token.value === ";" || token.value === ")") break;
      if (token.kind === "word" && matchClause(tokens, j) !== null) break;
      if (token.value === ",") hasComma = true;
    }
    if (token.value === "(") depth += 1;
    else if (token.value === ")") depth -= 1;
    if (needsSpace(prev, token, prevPrev)) length += 1;
    length += token.value.length;
    prevPrev = prev;
    prev = token;
  }
  return { length, hasComma };
}

export function formatTokens(tokens: Token[], options: FormatOptions): string {
  const out: string[] = [];
  const contexts: ParenContext[] = [];
  let clause: ClauseState | null = null;
  let line = "";
  let lineIndent = 0;
  let prev: Token | null = null;
  let prevPrev: Token | null = null;

  const indentCols = options.indent === "\t" ? 4 : options.indent.length;

  const indentText = (level: number): string => options.indent.repeat(Math.max(0, level));

  const flush = (): void => {
    if (line.length > 0) {
      out.push(indentText(lineIndent) + line.trimEnd());
      line = "";
    }
    prev = null;
    prevPrev = null;
  };

  const newline = (level: number): void => {
    flush();
    lineIndent = level;
  };

  const emitToken = (token: Token, text: string): void => {
    if (line.length === 0) {
      line = text;
    } else if (needsSpace(prev, token, prevPrev)) {
      line += " " + text;
    } else {
      line += text;
    }
    prevPrev = prev;
    prev = token;
  };

  const renderWord = (value: string): string => {
    if (!isKeyword(value)) return value;
    if (options.keywordCase === "lower") return value.toLowerCase();
    if (options.keywordCase === "keep") return value;
    return value.toUpperCase();
  };

  const currentContentIndent = (): number => (contexts.length > 0 ? contexts[contexts.length - 1]!.contentIndent : 0);

  const continuationIndent = (): number => (clause !== null ? clause.indent + 1 : currentContentIndent());

  const standaloneCommentIndent = (): number => {
    if (clause !== null) return clause.listStacked ? clause.indent + 1 : clause.indent;
    return currentContentIndent();
  };

  let index = 0;
  while (index < tokens.length) {
    const token = tokens[index]!;

    if (token.kind === "lineComment") {
      if (line.length === 0) lineIndent = standaloneCommentIndent();
      emitToken(token, token.value);
      newline(continuationIndent());
      index += 1;
      continue;
    }

    if (token.kind === "blockComment") {
      if (line.length === 0) {
        lineIndent = standaloneCommentIndent();
        emitToken(token, token.value);
        flush();
      } else {
        emitToken(token, token.value);
      }
      index += 1;
      continue;
    }

    if (token.value === ";") {
      emitToken(token, ";");
      flush();
      clause = null;
      lineIndent = currentContentIndent();
      if (index + 1 < tokens.length) out.push("");
      index += 1;
      continue;
    }

    if (token.value === "(") {
      emitToken(token, "(");
      let look = index + 1;
      while (look < tokens.length && isComment(tokens[look]!)) look += 1;
      const next = tokens[look];
      const isSubquery = next !== undefined && next.kind === "word" && SUBQUERY_STARTERS.has(next.value.toUpperCase());
      const openIndent = lineIndent;
      if (isSubquery) {
        contexts.push({ openIndent, contentIndent: openIndent + 1, multiline: true, clause });
        clause = null;
        newline(openIndent + 1);
      } else {
        contexts.push({ openIndent, contentIndent: openIndent + 1, multiline: false, clause: null });
      }
      index += 1;
      continue;
    }

    if (token.value === ")") {
      const context = contexts.pop();
      if (context !== undefined && context.multiline) {
        newline(context.openIndent);
        emitToken(token, ")");
        clause = context.clause;
      } else {
        emitToken(token, ")");
      }
      index += 1;
      continue;
    }

    if (token.value === ",") {
      emitToken(token, ",");
      if (clause !== null && !clause.listInline && contexts.length === clause.depth) {
        clause.listStacked = true;
        newline(clause.indent + 1);
      }
      index += 1;
      continue;
    }

    // "DO UPDATE SET" belongs to ON CONFLICT; keep it on the ON line instead of
    // opening phantom UPDATE / SET clauses.
    if (token.kind === "word" && token.value.toUpperCase() === "DO") {
      const afterDo = tokens[index + 1];
      if (afterDo !== undefined && afterDo.kind === "word" && afterDo.value.toUpperCase() === "UPDATE") {
        emitToken(token, renderWord(token.value));
        emitToken(afterDo, renderWord(afterDo.value));
        index += 2;
        const afterUpdate = tokens[index];
        if (afterUpdate !== undefined && afterUpdate.kind === "word" && afterUpdate.value.toUpperCase() === "SET") {
          emitToken(afterUpdate, renderWord(afterUpdate.value));
          index += 1;
        }
        continue;
      }
    }

    const canUseClauses = contexts.length === 0 || contexts[contexts.length - 1]!.multiline;
    const match = canUseClauses ? matchClause(tokens, index) : null;

    if (match !== null) {
      const baseIndent = currentContentIndent();
      // ON hangs under its JOIN; ON CONFLICT / ON in DDL stays at the clause level.
      const isJoinOn = match.words[0] === "ON" && clause !== null && clause.isJoin;
      const clauseIndent = isJoinOn ? baseIndent + 1 : baseIndent;
      const keywordText = match.words.join(" ");
      const measured = measureList(tokens, index + match.length);
      let listInline: boolean;
      if (!measured.hasComma) {
        // A one-item "list" cannot get shorter by moving it to the next line.
        listInline = true;
      } else if (options.listStyle === "stacked") {
        listInline = false;
      } else if (options.listStyle === "inline") {
        listInline = true;
      } else if (!LIST_CLAUSES.has(match.words[0]!)) {
        listInline = true;
      } else {
        listInline = clauseIndent * indentCols + keywordText.length + 1 + measured.length <= options.maxWidth;
      }
      newline(clauseIndent);
      clause = {
        indent: clauseIndent,
        depth: contexts.length,
        listInline,
        listStacked: !listInline,
        isJoin: match.words[match.words.length - 1] === "JOIN",
      };
      for (let w = 0; w < match.length; w += 1) {
        const wordToken = tokens[index + w]!;
        emitToken(wordToken, renderWord(wordToken.value));
      }
      if (!listInline) newline(clauseIndent + 1);
      index += match.length;
      continue;
    }

    if (token.kind === "word") {
      // After a cast operator the word is a type name, not a keyword.
      const isCastType = prev !== null && prev.value === "::";
      emitToken(token, isCastType ? token.value : renderWord(token.value));
    } else {
      emitToken(token, token.value);
    }
    index += 1;
  }

  flush();
  return out.length > 0 ? out.join("\n") + "\n" : "";
}
