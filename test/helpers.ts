import assert from "node:assert/strict";
import { isKeyword } from "../src/keywords.ts";
import type { Token } from "../src/tokens.ts";
import type { CliIO } from "../src/cli.ts";

/**
 * Assert two token streams are the same SQL: identical kinds and values, with
 * the one documented exception that keywords may change case.
 */
export function assertTokensPreserved(before: Token[], after: Token[]): void {
  assert.equal(after.length, before.length, `token count changed: ${before.length} -> ${after.length}`);
  for (let i = 0; i < before.length; i += 1) {
    const a = before[i]!;
    const b = after[i]!;
    assert.equal(b.kind, a.kind, `token ${i} kind changed: ${a.kind} -> ${b.kind}`);
    if (a.kind === "word" && isKeyword(a.value)) {
      assert.equal(b.value.toUpperCase(), a.value.toUpperCase(), `keyword ${i} changed beyond case`);
    } else {
      assert.equal(b.value, a.value, `token ${i} value changed`);
    }
  }
}

export interface CapturedIO {
  io: CliIO;
  out(): string;
  err(): string;
}

export function captureIO(stdin = ""): CapturedIO {
  let out = "";
  let err = "";
  return {
    io: {
      readStdin: async () => stdin,
      writeOut: (text) => {
        out += text;
      },
      writeErr: (text) => {
        err += text;
      },
    },
    out: () => out,
    err: () => err,
  };
}
