/** Shells sqlfmt can emit a completion script for. */
export const SHELLS = ["bash", "zsh", "fish", "pwsh"] as const;
export type Shell = (typeof SHELLS)[number];

export interface CompletionOption {
  /** Long option name, e.g. "--indent". */
  name: string;
  /** Short alias, e.g. "-h". */
  short?: string;
  /** Fixed values the option accepts, when it is a closed set. */
  values?: readonly string[];
  /** Human description used by zsh and fish. */
  description: string;
}

/** Every option the CLI understands, used to keep completions and help in sync. */
export const COMPLETION_OPTIONS: readonly CompletionOption[] = [
  { name: "--indent", values: ["2", "4", "tab"], description: "Indent width" },
  { name: "--keyword-case", values: ["upper", "lower", "keep"], description: "Keyword casing" },
  { name: "--max-width", description: "Max line width" },
  { name: "--list-style", values: ["auto", "stacked", "inline"], description: "Comma list style" },
  { name: "--check", description: "Exit 1 when not formatted" },
  { name: "--diff", description: "Print a unified diff" },
  { name: "--write", description: "Rewrite the file in place" },
  { name: "--config", description: "Config file path" },
  { name: "--completions", values: [...SHELLS], description: "Print a completion script" },
  { name: "--help", short: "-h", description: "Show help" },
  { name: "--version", short: "-v", description: "Show the version" },
];

function allFlagWords(): string[] {
  const words: string[] = [];
  for (const option of COMPLETION_OPTIONS) {
    if (option.short !== undefined) words.push(option.short);
    words.push(option.name);
  }
  return words;
}

function valueOptions(): CompletionOption[] {
  return COMPLETION_OPTIONS.filter((option) => option.values !== undefined);
}

function bashScript(program: string): string {
  const functionName = `_${program}`;
  const flags = allFlagWords().join(" ");
  const cases = valueOptions()
    .map((option) => `    ${option.name}) COMPREPLY=( $(compgen -W "${option.values!.join(" ")}" -- "$cur") ); return 0 ;;`)
    .join("\n");
  return `# bash completion for ${program} (install: ${program} --completions bash > /etc/bash_completion.d/${program})
${functionName}() {
  local cur prev
  COMPREPLY=()
  cur="\${COMP_WORDS[COMP_CWORD]}"
  prev="\${COMP_WORDS[COMP_CWORD-1]}"
  case "$prev" in
${cases}
  esac
  if [[ "$cur" == -* ]]; then
    COMPREPLY=( $(compgen -W "${flags}" -- "$cur") )
  else
    COMPREPLY=( $(compgen -f -- "$cur") )
  fi
}
complete -o bashdefault -o default -F ${functionName} ${program}
`;
}

function zshScript(program: string): string {
  const specs: string[] = [];
  for (const option of COMPLETION_OPTIONS) {
    const names = option.short !== undefined ? `{${option.short},${option.name}}` : option.name;
    if (option.values !== undefined) {
      specs.push(`    '${names}[${option.description}]:value:(${option.values.join(" ")})' \\`);
    } else if (option.name === "--max-width" || option.name === "--config") {
      specs.push(`    '${names}[${option.description}]:value:' \\`);
    } else {
      specs.push(`    '${names}[${option.description}]' \\`);
    }
  }
  return `#compdef ${program}
# zsh completion for ${program} (install: ${program} --completions zsh > "\${fpath[1]}/_${program}")
_${program}() {
  _arguments -s \\
${specs.join("\n")}
    '*:SQL file:_files'
}
_${program} "$@"
`;
}

function fishScript(program: string): string {
  const lines = [`# fish completion for ${program} (install: ${program} --completions fish > ~/.config/fish/completions/${program}.fish)`];
  for (const option of COMPLETION_OPTIONS) {
    const short = option.short !== undefined ? ` -s ${option.short.slice(1)}` : "";
    if (option.values !== undefined) {
      lines.push(
        `complete -c ${program}${short} -l ${option.name.slice(2)} -x -a "${option.values.join(" ")}" -d "${option.description}"`,
      );
    } else if (option.name === "--max-width" || option.name === "--config") {
      lines.push(`complete -c ${program}${short} -l ${option.name.slice(2)} -x -d "${option.description}"`);
    } else {
      lines.push(`complete -c ${program}${short} -l ${option.name.slice(2)} -d "${option.description}"`);
    }
  }
  return `${lines.join("\n")}\n`;
}

function pwshScript(program: string): string {
  const valueEntries = valueOptions()
    .map((option) => `        '${option.name}' = @(${option.values!.map((value) => `'${value}'`).join(", ")})`)
    .join("\n");
  const flags = allFlagWords().map((flag) => `'${flag}'`).join(", ");
  const takesFreeValue = COMPLETION_OPTIONS.filter(
    (option) => option.values === undefined && (option.name === "--max-width" || option.name === "--config"),
  )
    .map((option) => `'${option.name}'`)
    .join(", ");
  return `# pwsh completion for ${program} (add to your $PROFILE: ${program} --completions pwsh | Out-String | Invoke-Expression)
Register-ArgumentCompleter -Native -CommandName ${program} -ScriptBlock {
    param($wordToComplete, $commandAst, $cursorPosition)

    $line = $commandAst.ToString().Substring(0, $cursorPosition)
    $tokens = @($line -split '\\s+' | Where-Object { $_ -ne '' })
    $previous = if ($tokens.Count -ge 2) { $tokens[-2] } else { '' }

    $valueOptions = @{
${valueEntries}
    }
    if ($valueOptions.ContainsKey($previous)) {
        $valueOptions[$previous] | Where-Object { $_ -like "$wordToComplete*" } | ForEach-Object {
            [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterValue', $_)
        }
        return
    }
    if ($previous -in @(${takesFreeValue})) { return }

    if ($wordToComplete.StartsWith('-')) {
        @(${flags}) | Where-Object { $_ -like "$wordToComplete*" } | ForEach-Object {
            [System.Management.Automation.CompletionResult]::new($_, $_, 'ParameterName', $_)
        }
    }
}
`;
}

/** Render the completion script for one shell. */
export function completionScript(shell: Shell, program = "sqlfmt"): string {
  switch (shell) {
    case "bash":
      return bashScript(program);
    case "zsh":
      return zshScript(program);
    case "fish":
      return fishScript(program);
    case "pwsh":
      return pwshScript(program);
  }
}
