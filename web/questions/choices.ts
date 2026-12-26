import type { PartAnswer, QuestionPart } from "../../contract/question.ts";

// "text" is null while the field of another answer is closed, and "kept" is what it had when an option took its place.
export type Choice = { readonly options: readonly number[]; readonly text: string | null; readonly kept?: string };

export const emptyChoice: Choice = { options: [], text: null };

const letters = "ABCDEFGH";
export const letterOf = (option: number): string => letters.charAt(option);
export const optionOf = (key: string): number => (key.length === 1 ? letters.indexOf(key.toUpperCase()) : -1);

const textOf = ({ text }: Choice): string => text?.trim() ?? "";
export const isAnswered = (choice: Choice): boolean => choice.options.length > 0 || textOf(choice) !== "";

const withKept = (kept: string | undefined): Pick<Choice, "kept"> => (kept ? { kept } : {});

export function chosen(choice: Choice, option: number, { acceptsSeveral }: QuestionPart): Choice {
  if (!acceptsSeveral) return { options: [option], text: null, ...withKept(choice.text || choice.kept) };
  const options = choice.options.includes(option) ? choice.options.filter((one) => one !== option) : [...choice.options, option].toSorted((one, other) => one - other);
  return { ...choice, options };
}

// One answer only is either an option or a text. A field with a text never closes, because the text would be lost.
export function withField(choice: Choice, { acceptsSeveral }: QuestionPart): Choice {
  if (choice.text?.trim()) return choice;
  if (choice.text !== null) return { ...choice, text: null };
  return { options: acceptsSeveral ? choice.options : [], text: choice.kept ?? "" };
}

export const written = (choice: Choice, text: string): Choice => ({ ...choice, text });

// What the user reads as the answer of a part.
export const saidIn = (part: QuestionPart, choice: Choice): readonly string[] => [...choice.options.flatMap((option) => part.options[option]?.label ?? []), ...(textOf(choice) ? [textOf(choice)] : [])];

// Null while a part has no answer, because nothing leaves in halves.
export function answersOf(parts: readonly QuestionPart[], choices: readonly Choice[]): readonly PartAnswer[] | null {
  if (choices.length !== parts.length || !choices.every(isAnswered)) return null;
  return parts.map((part, index) => {
    const choice = choices[index] ?? emptyChoice;
    return { question: part.question, options: choice.options.flatMap((option) => part.options[option]?.label ?? []), text: textOf(choice) || null };
  });
}

export const isSentAtOnce = (parts: readonly QuestionPart[]): boolean => parts.length === 1 && parts[0]?.acceptsSeveral === false;

export const textsOf = (choices: readonly Choice[]): string => choices.map(textOf).filter(Boolean).join("\n\n");

// A text that wasn't sent goes after what the message already has.
export const withText = (draft: string, text: string): string => (draft.trim() ? `${draft}\n\n${text}` : text);
