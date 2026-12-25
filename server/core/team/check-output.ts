const longestOutput = 3000;
const escape = String.fromCodePoint(0x1b);
const bell = String.fromCodePoint(0x07);
const terminalCodes = new RegExp(String.raw`${escape}(?:\][^${bell}${escape}]*(?:${bell}|${escape}\\)?|\[[0-?]*[ -/]*[@-~]?|[ -/]*[0-~])`, "gu");
const unseen = /(?![\t\n])[\p{C}\p{Default_Ignorable_Code_Point}\u2028\u2029\u2800]/gu;

export function outputOfCheck(text: string): string {
  const plain = text.replaceAll(terminalCodes, "").replaceAll(/\r\n?/g, "\n").replaceAll(unseen, "");
  return [...plain].slice(-longestOutput).join("").trim();
}
