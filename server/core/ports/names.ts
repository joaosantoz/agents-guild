export const longestName = 50;
export const everyone = "everyone";

const refused = /[\p{C}\p{Default_Ignorable_Code_Point}\u2800\s,<>"'`;|&$()\\*?[\]{}!#~]|^[-@]/u;
const takenWords = [everyone, "user", "app", "list", "cancel"];

export const hiddenCharacter = /[\p{C}\p{Default_Ignorable_Code_Point}\u2800\u2028\u2029]/u;

export const normalName = (name: string): string => name.normalize("NFC");

export function isValidName(name: string): boolean {
  return name !== "" && [...name].length <= longestName && !refused.test(name) && !takenWords.includes(name.toLowerCase());
}

export function isValidRoomName(name: string): boolean {
  return name !== "" && name === name.trim() && [...name].length <= longestName && !hiddenCharacter.test(name);
}
