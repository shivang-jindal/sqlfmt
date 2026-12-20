import { dirname, join, resolve } from "node:path";

/** Name of the project config file searched for from the input file upward. */
export const CONFIG_FILENAME = ".sqlfmtrc.json";

/** Keys understood in .sqlfmtrc.json. */
export const CONFIG_KEYS = ["indent", "keywordCase", "maxWidth", "listStyle"] as const;

/** Formatting options a config file may set. Absent keys fall back to defaults. */
export interface FormatConfig {
  indent?: "2" | "4" | "tab";
  keywordCase?: "upper" | "lower" | "keep";
  maxWidth?: number;
  listStyle?: "auto" | "stacked" | "inline";
}

/** A config file that was found and parsed. */
export interface LoadedConfig {
  file: string;
  config: FormatConfig;
}

function fail(message: string): never {
  throw new Error(message);
}

/**
 * Validate one .sqlfmtrc.json document. Throws an Error whose message names
 * the file and the offending key; the CLI turns it into a usage error.
 */
export function parseConfig(raw: string, file: string): FormatConfig {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch (error) {
    fail(`'${file}' is not valid JSON: ${(error as Error).message}`);
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    fail(`'${file}' must contain a JSON object`);
  }
  const record = value as Record<string, unknown>;
  const unknown = Object.keys(record).filter((key) => !(CONFIG_KEYS as readonly string[]).includes(key));
  if (unknown.length > 0) {
    fail(`'${file}' has unknown ${unknown.length === 1 ? "key" : "keys"} ${unknown.map((key) => `"${key}"`).join(", ")}; expected ${CONFIG_KEYS.join(", ")}`);
  }

  const config: FormatConfig = {};
  if (Object.hasOwn(record, "indent")) {
    const indent = record.indent;
    if (indent === 2 || indent === 4) config.indent = String(indent) as "2" | "4";
    else if (indent === "tab") config.indent = "tab";
    else fail(`'${file}': "indent" must be 2, 4 or "tab" (got ${JSON.stringify(indent)})`);
  }
  if (Object.hasOwn(record, "keywordCase")) {
    const keywordCase = record.keywordCase;
    if (keywordCase === "upper" || keywordCase === "lower" || keywordCase === "keep") config.keywordCase = keywordCase;
    else fail(`'${file}': "keywordCase" must be "upper", "lower" or "keep" (got ${JSON.stringify(keywordCase)})`);
  }
  if (Object.hasOwn(record, "maxWidth")) {
    const maxWidth = record.maxWidth;
    if (typeof maxWidth !== "number" || !Number.isSafeInteger(maxWidth) || maxWidth < 1) {
      fail(`'${file}': "maxWidth" must be a positive integer (got ${JSON.stringify(maxWidth)})`);
    }
    config.maxWidth = maxWidth;
  }
  if (Object.hasOwn(record, "listStyle")) {
    const listStyle = record.listStyle;
    if (listStyle === "auto" || listStyle === "stacked" || listStyle === "inline") config.listStyle = listStyle;
    else fail(`'${file}': "listStyle" must be "auto", "stacked" or "inline" (got ${JSON.stringify(listStyle)})`);
  }
  return config;
}

/** Read one config file by exact path. */
export function loadConfigFile(file: string, readFile: (path: string) => string): LoadedConfig {
  let raw: string;
  try {
    raw = readFile(file);
  } catch (error) {
    fail(`cannot read config '${file}': ${(error as Error).message}`);
  }
  return { file, config: parseConfig(raw, file) };
}

/**
 * Search for .sqlfmtrc.json from startDir up to the filesystem root and return
 * the first one found. An unreadable (non-ENOENT) or invalid file is an error,
 * not a reason to keep searching.
 */
export function findConfig(startDir: string, readFile: (path: string) => string): LoadedConfig | null {
  let dir = resolve(startDir);
  for (;;) {
    const candidate = join(dir, CONFIG_FILENAME);
    try {
      const raw = readFile(candidate);
      return { file: candidate, config: parseConfig(raw, candidate) };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        fail(`cannot read config '${candidate}': ${(error as Error).message}`);
      }
    }
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}
