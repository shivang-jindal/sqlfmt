export type TokenKind =
  | "word"
  | "number"
  | "string"
  | "ident"
  | "dollarString"
  | "placeholder"
  | "operator"
  | "punctuation"
  | "lineComment"
  | "blockComment";

export interface Token {
  kind: TokenKind;
  value: string;
  /** 1-based line of the first character. */
  line: number;
  /** 1-based column of the first character. */
  column: number;
}

export class SqlTokenizeError extends Error {
  readonly line: number;
  readonly column: number;

  constructor(message: string, line: number, column: number) {
    super(`${message} (line ${line}, column ${column})`);
    this.name = "SqlTokenizeError";
    this.line = line;
    this.column = column;
  }
}

export function isComment(token: Token): boolean {
  return token.kind === "lineComment" || token.kind === "blockComment";
}
