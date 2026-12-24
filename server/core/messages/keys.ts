const stopKeys = ["\x1b", "\x03"];
const escape = String.fromCodePoint(27);
const bell = String.fromCodePoint(7);
const replies = [
  String.raw`\[[IO]`,
  String.raw`\[<\d+;\d+;\d+[Mm]`,
  String.raw`\[[?>]?[\d;]*c`,
  String.raw`\[\??[\d;]*[nR]`,
  String.raw`\[\??[\d;]*\$y`,
  String.raw`\[[468];\d+;\d+t`,
  String.raw`\]\d+;[ -~]*(?:${bell}|${escape}\\)`,
  String.raw`P[ -~]*${escape}\\`,
];
const notText = new RegExp(`^(?:${escape}(?:${replies.join("|")}))+$`);

export type Box = {
  readonly wasStopped: boolean;
  readonly hasTypedText: boolean;
  readonly endsWithBackslash: boolean;
};

export const untouched: Box = { wasStopped: false, hasTypedText: false, endsWithBackslash: false };

export const isReply = (keys: string): boolean => notText.test(keys);

const mouse = new RegExp(`^${escape}\\[<(\\d+);\\d+;\\d+[Mm]$`);

export function isKey(keys: string): boolean {
  const button = mouse.exec(keys)?.[1];
  return button === undefined ? !isReply(keys) : Number(button) < 32;
}

const endOfPaste = `${escape}[201~`;
const endsInBackslash = (keys: string) => (keys.endsWith(endOfPaste) ? keys.slice(0, -endOfPaste.length) : keys).endsWith("\\");

export function afterKeys(box: Box, keys: string): Box {
  if (isReply(keys)) return box;
  if (stopKeys.includes(keys)) return { ...box, wasStopped: true };
  if (keys === "\r" && !box.endsWithBackslash) return { ...box, hasTypedText: false };
  return { ...box, hasTypedText: true, endsWithBackslash: endsInBackslash(keys) };
}
