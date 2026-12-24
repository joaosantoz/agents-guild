export const longestName = 50;
export const everyone = "everyone";

const refused = /[\p{C}\p{Default_Ignorable_Code_Point}\u2800\s,<>"'`;|&$()\\*?[\]{}!#~]|^[-@]/u;
const takenWords = [everyone, "user", "app", "list", "cancel"];

export const normalName = (name: string): string => name.normalize("NFC");

export function isValidName(name: string): boolean {
  return name !== "" && [...name].length <= longestName && !refused.test(name) && !takenWords.includes(name.toLowerCase());
}
