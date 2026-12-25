import { dirname } from "node:path";
import { commandFileOf, inShell } from "../core/team/command-file.ts";

// The first argument of this program is the socket of the team, which is in the same folder as the command.
export const team = inShell(commandFileOf(dirname(process.argv[2] ?? "")));
