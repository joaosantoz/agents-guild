export const longestName = 50;

const refused = /[\p{C}\s,<>"'`]|^[-@]/u;
const takenWords = ["user", "app", "list", "cancel"];

export const normalName = (name: string): string => name.normalize("NFC");

export function isValidName(name: string): boolean {
  return name !== "" && [...name].length <= longestName && !refused.test(name) && !takenWords.includes(name.toLowerCase());
}
