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

type Text = {
  readonly hasTypedText: boolean;
  readonly endsWithBackslash: boolean;
};

export type Box = Text & {
  readonly wasStopped: boolean;
  readonly answer: Text;
};

const noText: Text = { hasTypedText: false, endsWithBackslash: false };
export const untouched: Box = { ...noText, wasStopped: false, answer: noText };

export const hasText = ({ hasTypedText, answer }: Box): boolean => hasTypedText || answer.hasTypedText;

export const isReply = (keys: string): boolean => notText.test(keys);

const mouse = new RegExp(`^${escape}\\[<(\\d+);\\d+;\\d+[Mm]$`);

export function isKey(keys: string): boolean {
  const button = mouse.exec(keys)?.[1];
  return button === undefined ? !isReply(keys) : Number(button) < 32;
}

const endOfPaste = `${escape}[201~`;
const endsInBackslash = (keys: string) => (keys.endsWith(endOfPaste) ? keys.slice(0, -endOfPaste.length) : keys).endsWith("\\");

const choice = new RegExp(`^(?:(?:${escape}[[O][A-D])+|\\t| |\\d)$`);
const textOf = (keys: string): Text => ({ hasTypedText: true, endsWithBackslash: endsInBackslash(keys) });

function afterAnswer(box: Box, keys: string): Box {
  if (choice.test(keys)) return box;
  const isSent = keys === "\r" && !box.answer.endsWithBackslash;
  return { ...box, answer: isSent ? noText : textOf(keys) };
}

export function afterKeys(box: Box, keys: string, isAsking = false): Box {
  if (isReply(keys)) return box;
  if (stopKeys.includes(keys)) return { ...box, wasStopped: true };
  if (isAsking) return afterAnswer(box, keys);
  if (keys === "\r" && !box.endsWithBackslash && !box.answer.endsWithBackslash) return { ...box, ...noText, answer: noText };
  return { ...box, ...textOf(keys), answer: { ...box.answer, endsWithBackslash: false } };
}
