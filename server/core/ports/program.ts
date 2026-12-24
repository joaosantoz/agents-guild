import type { Terminal } from "./terminals.ts";

const shells = ["sh", "bash", "zsh", "fish", "dash", "ash", "ksh", "csh", "tcsh", "nu", "pwsh"];

export function programName(command: string): string {
  return command.slice(command.lastIndexOf("/") + 1);
}

function isSame(command: string | null | undefined, program: string): boolean {
  const name = programName(program);
  return typeof command === "string" && name !== "" && !shells.includes(name) && programName(command) === name;
}

export function isStartedAs(terminal: Terminal, program: string): boolean {
  return isSame(terminal.command[0], program);
}

export function isRunning(terminal: Terminal, program: string): boolean {
  return isStartedAs(terminal, program) || isSame(terminal.foregroundProgram, program);
}
