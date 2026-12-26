// One rule for every text: only this word is no text, and the file has it.
export const isFromInput = (text: string | undefined): boolean => text === undefined || text === "-";

export const inputRule = "In message, room write, note add, note edit, board and card result, a TEXT that is only - is read from a file: - < FILE";
