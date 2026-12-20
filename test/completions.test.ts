import assert from "node:assert/strict";
import { test } from "node:test";
import { runCli } from "../src/cli.ts";
import { COMPLETION_OPTIONS, completionScript, SHELLS } from "../src/completions.ts";
import { captureIO } from "./helpers.ts";

test("every shell renders a script naming the program and every long option", () => {
  for (const shell of SHELLS) {
    const script = completionScript(shell);
    assert.match(script, /sqlfmt/, shell);
    for (const option of COMPLETION_OPTIONS) {
      const named = script.includes(option.name) || script.includes(`-l ${option.name.slice(2)}`);
      assert.ok(named, `${shell} is missing ${option.name}`);
    }
  }
});

test("scripts use the native completion mechanism of each shell", () => {
  assert.match(completionScript("bash"), /complete -o bashdefault -o default -F _sqlfmt sqlfmt/);
  assert.match(completionScript("zsh"), /^#compdef sqlfmt\n/);
  assert.match(completionScript("zsh"), /_arguments -s/);
  assert.match(completionScript("fish"), /^# fish completion for sqlfmt/m);
  assert.match(completionScript("fish"), /complete -c sqlfmt/);
  assert.match(completionScript("pwsh"), /Register-ArgumentCompleter -Native -CommandName sqlfmt/);
});

test("closed-set options offer their values in every shell", () => {
  for (const shell of SHELLS) {
    const script = completionScript(shell);
    for (const value of ["upper", "lower", "keep", "stacked", "inline", "pwsh"]) {
      assert.ok(script.includes(value), `${shell} is missing value ${value}`);
    }
  }
});

test("--completions prints the script and exits 0", async () => {
  for (const shell of SHELLS) {
    const captured = captureIO();
    const code = await runCli(["--completions", shell], captured.io);
    assert.equal(code, 0, shell);
    assert.equal(captured.out(), completionScript(shell));
    assert.equal(captured.err(), "");
  }
});

test("--completions rejects unknown shells and missing values", async () => {
  const bad = captureIO();
  assert.equal(await runCli(["--completions", "powershell"], bad.io), 2);
  assert.match(bad.err(), /--completions must be bash, zsh, fish or pwsh/);

  const missing = captureIO();
  assert.equal(await runCli(["--completions"], missing.io), 2);
  assert.match(missing.err(), /needs a value/);
});

test("help documents exactly the options completions know about", async () => {
  const captured = captureIO();
  assert.equal(await runCli(["--help"], captured.io), 0);
  const documented = new Set(captured.out().match(/--[a-z-]+/g) ?? []);
  const known = new Set(COMPLETION_OPTIONS.map((option) => option.name));
  assert.deepEqual([...documented].sort(), [...known].sort());
});
