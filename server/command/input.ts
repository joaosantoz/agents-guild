import type { CommandAction } from "../../contract/command.ts";

// This word is no text: the file has it.
export const fromInput = "-";

export const inputRule = "In every command, a TEXT, a TITLE or a NAME that is only - is read from a file: - < FILE";

export function fieldsFromInput(action: CommandAction): readonly string[] {
  const fields: string[] = [];
  JSON.stringify(action, (name, value: unknown) => {
    if (value === fromInput) fields.push(name);
    return value;
  });
  return fields;
}

export const withInput = (action: CommandAction, text: string): CommandAction => JSON.parse(JSON.stringify(action), (_name, value: unknown) => (value === fromInput ? text : value));
