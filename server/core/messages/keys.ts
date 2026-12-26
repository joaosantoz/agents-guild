import type { InputKind } from "../ports/send-records.ts";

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

type Draft = {
  readonly hasTypedText: boolean;
  readonly endsWithBackslash: boolean;
  readonly isPlain: boolean;
  readonly hasStart: boolean;
};

export type Box = Draft & {
  readonly wasStopped: boolean;
  readonly answer: Draft;
};

export type Moment = "stopped" | "working" | "asking" | "unknown";

const noText: Draft = { hasTypedText: false, endsWithBackslash: false, isPlain: true, hasStart: false };
export const untouched: Box = { ...noText, wasStopped: false, answer: noText };

export const hasText = ({ hasTypedText, answer }: Box): boolean => hasTypedText || answer.hasTypedText;
export const withoutText = (box: Box): Box => ({ ...box, ...noText, answer: noText });

export const isReply = (keys: string): boolean => notText.test(keys);

const mouse = new RegExp(`^${escape}\\[<(\\d+);\\d+;\\d+[Mm]$`);

export function isKey(keys: string): boolean {
  const button = mouse.exec(keys)?.[1];
  return button === undefined ? !isReply(keys) : Number(button) < 32;
}

const focus = new RegExp(`^${escape}\\[[IO]`);
const firstMouse = new RegExp(`^${escape}\\[<(\\d+);`);

export function inputKindOf(keys: string): InputKind {
  if (!isReply(keys)) return "key";
  if (focus.test(keys)) return "focus";
  const code = firstMouse.exec(keys)?.[1];
  if (code === undefined) return "reply";
  if (Number(code) & 64) return "wheel";
  return Number(code) & 32 ? "mouseMove" : "mouseButton";
}

const movements = new RegExp(`^(?:${escape}\\[<\\d+;\\d+;\\d+M)+$`);
const codes = new RegExp(`${escape}\\[<(\\d+);`, "g");

// Only movement and wheel, also with a button down. A press or a release of a button makes it false.
export const isOnlyMovement = (keys: string): boolean => movements.test(keys) && [...keys.matchAll(codes)].every(([, code]) => (Number(code) & (32 | 64)) > 0);

const paste = new RegExp(`^${escape}\\[200~([^${escape}]*)${escape}\\[201~$`);
const choice = new RegExp(`^(?:(?:${escape}[[O][A-D])+|\\t| |\\d)$`);
const special = /[\p{Cc}@]/u;
const specialInPaste = /[^\P{Cc}\t\r\n]|@/u;
const endOfPaste = `${escape}[201~`;
const endsInBackslash = (keys: string) => (keys.endsWith(endOfPaste) ? keys.slice(0, -endOfPaste.length) : keys).endsWith("\\");
const startOfCommand = /^\s*[/!#?]/;

function afterText({ isPlain, hasStart }: Draft, keys: string): Draft {
  const pasted = paste.exec(keys)?.[1];
  const text = pasted ?? keys;
  const isCommon = !(pasted === undefined ? special : specialInPaste).test(text) && (hasStart || !startOfCommand.test(text));
  return { hasTypedText: true, endsWithBackslash: endsInBackslash(keys), isPlain: isPlain && isCommon, hasStart: hasStart || text.trim() !== "" };
}

export const isSending = (box: Box, keys: string): boolean => keys === "\r" && !box.endsWithBackslash && !box.answer.endsWithBackslash;

function afterAnswer(box: Box, keys: string): Box {
  if (choice.test(keys)) return box;
  const isSent = keys === "\r" && !box.answer.endsWithBackslash;
  return { ...box, answer: isSent ? noText : afterText(box.answer, keys) };
}

export function afterKeys(box: Box, keys: string, moment: Moment): Box {
  if (isReply(keys)) return box;
  if (stopKeys.includes(keys)) return { ...box, wasStopped: true };
  if (moment === "asking") return afterAnswer(box, keys);
  if (!isSending(box, keys)) return { ...box, ...afterText(box, keys), answer: { ...box.answer, endsWithBackslash: false } };
  if (!hasText(box)) return box;
  return moment === "working" && box.isPlain && box.answer.isPlain ? withoutText(box) : { ...box, isPlain: false };
}
