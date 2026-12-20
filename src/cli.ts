#!/usr/bin/env node
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { findConfig, loadConfigFile, type FormatConfig } from "./config.ts";
import { completionScript, SHELLS, type Shell } from "./completions.ts";
import { unifiedDiff } from "./diff.ts";
import { format, type KeywordCase, type ListStyle } from "./formatter.ts";
import { SqlTokenizeError } from "./tokens.ts";

const VERSION = "0.1.0";

const HELP = `sqlfmt - format SQL from the command line

Usage:
  sqlfmt [file|-] [options]

Reads SQL from FILE, or standard input when FILE is - or omitted, and writes
the formatted SQL to standard output. Strings, quoted identifiers,
dollar-quoted bodies and comments are preserved; only layout changes.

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

Config:
  .sqlfmtrc.json is read from the input file's directory upward (from the
  current directory for stdin), or from --config PATH. Keys: indent (2, 4 or
  "tab"), keywordCase, maxWidth, listStyle. Precedence, highest first:
  command-line flags, config file, built-in defaults.

Exit codes:
  0  success
  1  --check or --diff found changes
  2  usage error or unreadable/unparseable input
`;

export interface CliIO {
  readStdin(): Promise<string>;
  writeOut(text: string): void;
  writeErr(text: string): void;
}

export interface CliDeps {
  readFile?: (path: string) => string;
  writeFile?: (path: string, text: string) => void;
  version?: string;
  /** Directory config search starts from for stdin; defaults to process.cwd(). */
  cwd?: string;
}

class CliError extends Error {
  readonly exitCode: number;
  readonly showHint: boolean;

  constructor(message: string, exitCode = 2, showHint = false) {
    super(message);
    this.name = "CliError";
    this.exitCode = exitCode;
    this.showHint = showHint;
  }
}

interface ParsedArgs {
  file: string | null;
  config: string | null;
  completions: Shell | null;
  indent: "2" | "4" | "tab" | null;
  keywordCase: KeywordCase | null;
  maxWidth: number | null;
  listStyle: ListStyle | null;
  check: boolean;
  diff: boolean;
  write: boolean;
  help: boolean;
  version: boolean;
}

function parseArgs(argv: string[]): ParsedArgs {
  const parsed: ParsedArgs = {
    file: null,
    config: null,
    completions: null,
    indent: null,
    keywordCase: null,
    maxWidth: null,
    listStyle: null,
    check: false,
    diff: false,
    write: false,
    help: false,
    version: false,
  };

  let onlyPositionals = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (!onlyPositionals && arg === "--") {
      onlyPositionals = true;
      continue;
    }
    if (!onlyPositionals && arg.startsWith("-") && arg !== "-") {
      const eq = arg.indexOf("=");
      const flag = eq === -1 ? arg : arg.slice(0, eq);
      const inlineValue = eq === -1 ? null : arg.slice(eq + 1);
      const takeValue = (): string => {
        if (inlineValue !== null) return inlineValue;
        const next = argv[i + 1];
        if (next === undefined) throw new CliError(`option '${flag}' needs a value`, 2, true);
        i += 1;
        return next;
      };
      switch (flag) {
        case "-h":
        case "--help":
          parsed.help = true;
          break;
        case "-v":
        case "--version":
          parsed.version = true;
          break;
        case "--check":
          parsed.check = true;
          break;
        case "--diff":
          parsed.diff = true;
          break;
        case "--write":
          parsed.write = true;
          break;
        case "--indent": {
          const value = takeValue();
          if (value !== "2" && value !== "4" && value !== "tab") {
            throw new CliError(`--indent must be 2, 4 or tab (got '${value}')`, 2, true);
          }
          parsed.indent = value;
          break;
        }
        case "--keyword-case": {
          const value = takeValue();
          if (value !== "upper" && value !== "lower" && value !== "keep") {
            throw new CliError(`--keyword-case must be upper, lower or keep (got '${value}')`, 2, true);
          }
          parsed.keywordCase = value;
          break;
        }
        case "--max-width": {
          const value = takeValue();
          const width = Number(value);
          if (!/^\d+$/.test(value) || !Number.isSafeInteger(width) || width < 1) {
            throw new CliError(`--max-width must be a positive integer (got '${value}')`, 2, true);
          }
          parsed.maxWidth = width;
          break;
        }
        case "--list-style": {
          const value = takeValue();
          if (value !== "auto" && value !== "stacked" && value !== "inline") {
            throw new CliError(`--list-style must be auto, stacked or inline (got '${value}')`, 2, true);
          }
          parsed.listStyle = value;
          break;
        }
        case "--config":
          parsed.config = takeValue();
          break;
        case "--completions": {
          const value = takeValue();
          if (!(SHELLS as readonly string[]).includes(value)) {
            throw new CliError(`--completions must be bash, zsh, fish or pwsh (got '${value}')`, 2, true);
          }
          parsed.completions = value as Shell;
          break;
        }
        default:
          throw new CliError(`unknown option '${arg}'`, 2, true);
      }
      continue;
    }
    if (parsed.file !== null) throw new CliError(`unexpected extra argument '${arg}'`, 2, true);
    parsed.file = arg;
  }

  return parsed;
}

/**
 * Run the CLI and return the exit code. IO and file reading are injectable so
 * tests never spawn a process or touch the network.
 */
export async function runCli(argv: string[], io: CliIO, deps: CliDeps = {}): Promise<number> {
  const readFile = deps.readFile ?? ((path: string) => readFileSync(path, "utf8"));
  const writeFile = deps.writeFile ?? ((path: string, text: string) => writeFileSync(path, text));
  try {
    const args = parseArgs(argv);
    if (args.help) {
      io.writeOut(HELP);
      return 0;
    }
    if (args.version) {
      io.writeOut(`sqlfmt ${deps.version ?? VERSION}\n`);
      return 0;
    }
    if (args.completions !== null) {
      io.writeOut(completionScript(args.completions));
      return 0;
    }
    if (args.write) {
      if (args.check || args.diff) throw new CliError("--write cannot be combined with --check or --diff", 2, true);
      if (args.file === null || args.file === "-") {
        throw new CliError("--write needs a file path; it cannot rewrite stdin", 2, true);
      }
    }

    const label = args.file === null || args.file === "-" ? "<stdin>" : args.file;
    let input: string;
    if (args.file === null || args.file === "-") {
      input = await io.readStdin();
    } else {
      try {
        input = readFile(args.file);
      } catch (error) {
        throw new CliError(`cannot read '${args.file}': ${(error as Error).message}`);
      }
    }

    let formatted: string;
    try {
      const startDir =
        args.file !== null && args.file !== "-"
          ? dirname(resolve(args.file))
          : resolve(deps.cwd ?? process.cwd());
      let config: FormatConfig = {};
      try {
        const loaded = args.config !== null ? loadConfigFile(resolve(args.config), readFile) : findConfig(startDir, readFile);
        config = loaded?.config ?? {};
      } catch (error) {
        throw new CliError((error as Error).message, 2, true);
      }
      const indent = args.indent ?? config.indent ?? "2";
      formatted = format(input, {
        indent: indent === "tab" ? "\t" : " ".repeat(Number(indent)),
        keywordCase: args.keywordCase ?? config.keywordCase ?? "upper",
        maxWidth: args.maxWidth ?? config.maxWidth ?? 100,
        listStyle: args.listStyle ?? config.listStyle ?? "auto",
      });
    } catch (error) {
      if (error instanceof SqlTokenizeError) throw new CliError(`cannot format ${label}: ${error.message}`);
      throw error;
    }

    const changed = formatted !== input;

    if (args.write) {
      if (changed && args.file !== null && args.file !== "-") {
        try {
          writeFile(args.file, formatted);
        } catch (error) {
          throw new CliError(`cannot write '${args.file}': ${(error as Error).message}`);
        }
      }
      return 0;
    }

    if (args.diff) {
      io.writeOut(unifiedDiff(input, formatted, label, label));
      return changed ? 1 : 0;
    }

    if (args.check) {
      if (changed) {
        io.writeErr(`sqlfmt: ${label} is not formatted (run: sqlfmt ${args.file ?? "-"})\n`);
        return 1;
      }
      return 0;
    }

    io.writeOut(formatted);
    return 0;
  } catch (error) {
    if (error instanceof CliError) {
      io.writeErr(`sqlfmt: ${error.message}\n`);
      if (error.showHint) io.writeErr("Try 'sqlfmt --help' for usage.\n");
      return error.exitCode;
    }
    throw error;
  }
}

function readStdin(): Promise<string> {
  return new Promise((resolvePromise, reject) => {
    let data = "";
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk) => {
      data += chunk;
    });
    process.stdin.on("end", () => resolvePromise(data));
    process.stdin.on("error", reject);
  });
}

const isMain =
  process.argv[1] !== undefined && import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMain) {
  const io: CliIO = {
    readStdin,
    writeOut: (text) => process.stdout.write(text),
    writeErr: (text) => process.stderr.write(text),
  };
  process.exitCode = await runCli(process.argv.slice(2), io);
}
