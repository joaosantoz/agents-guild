import type { FilePath } from "../formatted/path.ts";
import type { lastChoice } from "../last-choice.ts";
import type { Picture, ReadFile } from "./requests.ts";
import type { Refused } from "./texts.ts";

// `anchor` is the button of the path. The box of a refusal appears beside it, and the focus goes back to it.
export type AskedFrom<Anchor> = { readonly bot: { readonly id: number; readonly name: string }; readonly file: FilePath; readonly anchor: Anchor };
// `id` is another one each time that a file is opened, and stays when it is read again.
export type TextFrom<Anchor> = { readonly id: number; readonly asked: AskedFrom<Anchor>; readonly text: string; readonly readAtMilliseconds: number; readonly isReading: boolean; readonly problem: string | null };
export type PictureFrom<Anchor> = Picture & { readonly asked: AskedFrom<Anchor> };
export type NoteFrom<Anchor> = { readonly asked: AskedFrom<Anchor>; readonly refused: Refused | null };

type Box<Value> = { value: Value };
type Tools = {
  readonly read: ReadFile;
  readonly after: (milliseconds: number, work: () => void) => () => void;
  readonly now: () => number;
  readonly box: <Value>(value: Value) => Box<Value>;
  readonly choices: Pick<typeof lastChoice, "choose" | "wait">;
};

const millisecondsWithoutNote = 300;
const nothing = (): void => {};

export function createFiles<Anchor>({ read, after, now, box, choices }: Tools) {
  const text = box<TextFrom<Anchor> | null>(null);
  const picture = box<PictureFrom<Anchor> | null>(null);
  const note = box<NoteFrom<Anchor> | null>(null);
  let opening: AskedFrom<Anchor> | null = null;
  let openings = 0;
  let stopTimer = nothing;

  function hideNote(): void {
    stopTimer();
    note.value = null;
  }

  function forget(): void {
    opening = null;
    hideNote();
  }

  // The answer of a file that isn't wanted anymore is thrown away, because of another file, another place or a letter that began.
  async function open(asked: AskedFrom<Anchor>): Promise<void> {
    choices.choose();
    forget();
    opening = asked;
    openings += 1;
    stopTimer = after(millisecondsWithoutNote, () => (note.value = { asked, refused: null }));
    const answer = await choices.wait(read(asked.bot, asked.file.path));
    if (opening !== asked) return;
    forget();
    if (answer?.kind === "text") text.value = { id: openings, asked, text: answer.text, readAtMilliseconds: now(), isReading: false, problem: null };
    else if (answer?.kind === "picture") picture.value = { asked, blob: answer.blob, width: answer.width, height: answer.height };
    else if (answer) note.value = { asked, refused: answer };
  }

  async function readAgain(): Promise<void> {
    const before = text.value;
    if (!before || before.isReading) return;
    const { asked } = before;
    text.value = { ...before, isReading: true, problem: null };
    const answer = await read(asked.bot, asked.file.path);
    if (text.value?.asked !== asked) return;
    if (answer.kind === "text") text.value = { ...before, text: answer.text, readAtMilliseconds: now(), isReading: false, problem: null };
    else text.value = { ...before, problem: answer.kind === "refused" ? answer.message : "This file is a picture now." };
  }

  return {
    text,
    picture,
    note,
    open,
    readAgain,
    hideNote,
    forget,
    closeText: (): void => void (text.value = null),
    closePicture: (): void => void (picture.value = null),
    // Another conversation, whose bot can be another.
    leave: (): void => {
      forget();
      text.value = null;
      picture.value = null;
    },
  };
}
