type DiffOp =
  | { type: " "; line: string }
  | { type: "-"; line: string }
  | { type: "+"; line: string };

const HUNK_CONTEXT = 3;
// LCS is O(n*m); above this many cells fall back to a plain removed/added block.
const LCS_CELL_LIMIT = 4_000_000;

// Marks a final line that has no trailing newline, so it cannot compare equal
// to the same text with one. NUL is not valid in SQL text.
const NO_NEWLINE = "\u0000";

function splitLines(text: string): string[] {
  const lines = text.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  if (lines.length > 0 && !text.endsWith("\n")) lines[lines.length - 1] += NO_NEWLINE;
  return lines;
}

function lcsOps(a: string[], b: string[]): DiffOp[] {
  const n = a.length;
  const m = b.length;
  if (n * m > LCS_CELL_LIMIT) {
    return [...a.map((line): DiffOp => ({ type: "-", line })), ...b.map((line): DiffOp => ({ type: "+", line }))];
  }
  const width = m + 1;
  const table = new Int32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i * width + j] =
        a[i] === b[j]
          ? table[(i + 1) * width + j + 1]! + 1
          : Math.max(table[(i + 1) * width + j]!, table[i * width + j + 1]!);
    }
  }
  const ops: DiffOp[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ type: " ", line: a[i]! });
      i += 1;
      j += 1;
    } else if (table[(i + 1) * width + j]! >= table[i * width + j + 1]!) {
      ops.push({ type: "-", line: a[i]! });
      i += 1;
    } else {
      ops.push({ type: "+", line: b[j]! });
      j += 1;
    }
  }
  while (i < n) {
    ops.push({ type: "-", line: a[i]! });
    i += 1;
  }
  while (j < m) {
    ops.push({ type: "+", line: b[j]! });
    j += 1;
  }
  return ops;
}

function hunkRange(start: number, count: number): string {
  // Unified diff convention: an empty range points at the line before it.
  return count === 0 ? `${start},0` : `${start + 1},${count}`;
}

/**
 * Unified diff of two texts as a single hunk (with 3 lines of context).
 * Returns "" when the texts are identical.
 */
export function unifiedDiff(oldText: string, newText: string, oldName: string, newName: string): string {
  const oldLines = splitLines(oldText);
  const newLines = splitLines(newText);

  let prefix = 0;
  while (prefix < oldLines.length && prefix < newLines.length && oldLines[prefix] === newLines[prefix]) prefix += 1;
  if (prefix === oldLines.length && prefix === newLines.length) return "";

  let suffix = 0;
  while (
    suffix < oldLines.length - prefix &&
    suffix < newLines.length - prefix &&
    oldLines[oldLines.length - 1 - suffix] === newLines[newLines.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const start = Math.max(0, prefix - HUNK_CONTEXT);
  const oldEnd = Math.min(oldLines.length, oldLines.length - suffix + HUNK_CONTEXT);
  const newEnd = Math.min(newLines.length, newLines.length - suffix + HUNK_CONTEXT);
  const oldSlice = oldLines.slice(start, oldEnd);
  const newSlice = newLines.slice(start, newEnd);

  const ops = lcsOps(oldSlice, newSlice);

  const header = `@@ -${hunkRange(start, oldSlice.length)} +${hunkRange(start, newSlice.length)} @@`;
  const body: string[] = [];
  for (const op of ops) {
    const missingNewline = op.line.endsWith(NO_NEWLINE);
    const line = missingNewline ? op.line.slice(0, -1) : op.line;
    body.push(`${op.type}${line}`);
    if (missingNewline) body.push("\\ No newline at end of file");
  }
  return [`--- a/${oldName}`, `+++ b/${newName}`, header, ...body].join("\n") + "\n";
}
