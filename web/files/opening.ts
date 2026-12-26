import { type FilePath, isKnownText } from "../formatted/path.ts";
import type { lastChoice } from "../last-choice.ts";
import type { SentFile } from "../images/sent-files.ts";
import type { FilePlace, OpenOutside, Picture, ReadFile } from "./requests.ts";
import { canBeInFolder, notPicture, type Refused } from "./texts.ts";

// `anchor` is what was clicked. The box of a refusal appears beside it, and the focus goes back to it. `among` has every picture of the same message.
export type AskedFrom<Anchor> = { readonly bot: { readonly id: number; readonly name: string }; readonly file: FilePath; readonly anchor: Anchor; readonly among: readonly FilePath[] };
// `id` is another one each time that a file is opened, and stays when it is read again.
export type TextFrom<Anchor> = { readonly id: number; readonly asked: AskedFrom<Anchor>; readonly text: string; readonly place: FilePlace; readonly readAtMilliseconds: number; readonly isReading: boolean; readonly problem: string | null };
// `id` is another one each time that a picture is opened, and stays when the user goes to the next one. `file` is the one on the screen, and `shown` is null while it is read. `among` has the pictures of the message that are in the folder of its bot, and none when this one is in another folder.
export type PictureFrom<Anchor> = { readonly id: number; readonly asked: AskedFrom<Anchor>; readonly file: FilePath; readonly among: readonly FilePath[]; readonly shown: Picture | null; readonly problem: string | null };
// A file that the user sent, read by its identifier and not in the folder of a bot.
export type SentTextFrom<Anchor> = { readonly id: number; readonly file: SentFile; readonly anchor: Anchor; readonly text: string };
// `canOpenHere` is for a file that the app shows and the system isn't asked to open.
export type PathNoteFrom<Anchor> = { readonly asked: AskedFrom<Anchor>; readonly isOutside: boolean; readonly refused: Refused | null; readonly canOpenHere: boolean };
// About a file that the user sent, which has no path: `text` is null while it is opened.
// `canDelete` is the file that the box can delete.
export type SentNoteFrom<Anchor> = { readonly sent: { readonly anchor: Anchor; readonly text: string | null; readonly canDelete: SentFile | null } };
export type NoteFrom<Anchor> = PathNoteFrom<Anchor> | SentNoteFrom<Anchor>;
export const anchorOf = <Anchor>(note: NoteFrom<Anchor>): Anchor => ("sent" in note ? note.sent.anchor : note.asked.anchor);

type Box<Value> = { value: Value };
type Tools = {
  readonly read: ReadFile;
  readonly outside: OpenOutside;
  readonly after: (milliseconds: number, work: () => void) => () => void;
  readonly now: () => number;
  readonly folderOf: (bot: number) => string | null;
  readonly box: <Value>(value: Value) => Box<Value>;
  readonly choices: Pick<typeof lastChoice, "choose" | "wait">;
};

const millisecondsWithoutNote = 300;
const nothing = (): void => {};

export function createFiles<Anchor>({ read, outside, after, now, folderOf, box, choices }: Tools) {
  const text = box<TextFrom<Anchor> | null>(null);
  const picture = box<PictureFrom<Anchor> | null>(null);
  const note = box<NoteFrom<Anchor> | null>(null);
  const sentText = box<SentTextFrom<Anchor> | null>(null);
  let opening: { readonly anchor: Anchor } | null = null;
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

  function amongOf({ bot, among }: AskedFrom<Anchor>, place: FilePlace): readonly FilePath[] {
    if (place.bot !== bot.id) return [];
    const folder = folderOf(bot.id);
    return among.filter(({ path }) => canBeInFolder(path, folder));
  }

  // The answer of a file that isn't wanted anymore is thrown away, because of another file, another place or a letter that began.
  async function open(asked: AskedFrom<Anchor>): Promise<void> {
    choices.choose();
    forget();
    opening = asked;
    openings += 1;
    stopTimer = after(millisecondsWithoutNote, () => (note.value = { asked, isOutside: false, refused: null, canOpenHere: false }));
    const answer = await choices.wait(read(asked.bot, asked.file.path));
    if (opening !== asked) return;
    forget();
    if (answer?.kind === "text") {
      sentText.value = null;
      text.value = { id: openings, asked, text: answer.text, place: answer.place, readAtMilliseconds: now(), isReading: false, problem: null };
    } else if (answer?.kind === "picture") picture.value = { id: openings, asked, file: asked.file, among: amongOf(asked, answer.place), shown: answer, problem: null };
    else if (answer) note.value = { asked, isOutside: false, refused: answer, canOpenHere: false };
  }

  // Null from `readSent` says that the file can't be seen, and its place in the message tells why.
  async function openSent(file: SentFile, anchor: Anchor, readSent: (id: string) => Promise<string | null>): Promise<void> {
    choices.choose();
    forget();
    const asked = { anchor };
    opening = asked;
    openings += 1;
    stopTimer = after(millisecondsWithoutNote, () => (note.value = { sent: { anchor, text: null, canDelete: null } }));
    const answer = await choices.wait(readSent(file.id));
    if (opening !== asked) return;
    forget();
    if (answer === null) return;
    text.value = null;
    sentText.value = { id: openings, file, anchor, text: answer };
  }

  function tell(anchor: Anchor, message: string, canDelete: SentFile): void {
    choices.choose();
    forget();
    note.value = { sent: { anchor, text: message, canDelete } };
  }

  // In the program that the system uses for the file.
  async function openOutside(asked: AskedFrom<Anchor>): Promise<void> {
    choices.choose();
    forget();
    opening = asked;
    stopTimer = after(millisecondsWithoutNote, () => (note.value = { asked, isOutside: true, refused: null, canOpenHere: false }));
    const answer = await choices.wait(outside(asked.bot, asked.file.path));
    if (opening !== asked) return;
    forget();
    if (answer?.kind === "refused") note.value = { asked, isOutside: true, refused: answer, canOpenHere: answer.code === "file_kind_not_opened" && isKnownText(asked.file.path) };
  }

  // To the next picture of the message, or to the previous one.
  async function turn(step: 1 | -1): Promise<void> {
    const before = picture.value;
    if (!before) return;
    const { asked, among } = before;
    const at = among.findIndex(({ path }) => path === before.file.path);
    const file = at < 0 ? undefined : among[at + step];
    if (!file) return;
    const turned: PictureFrom<Anchor> = { id: before.id, asked, file, among, shown: null, problem: null };
    picture.value = turned;
    const answer = await read(asked.bot, file.path);
    if (picture.value !== turned) return;
    if (answer.kind === "picture") picture.value = { ...turned, shown: answer };
    else picture.value = { ...turned, problem: answer.kind === "refused" ? answer.message : notPicture };
  }

  async function readAgain(): Promise<void> {
    const before = text.value;
    if (!before || before.isReading) return;
    const { asked } = before;
    text.value = { ...before, isReading: true, problem: null };
    const answer = await read(asked.bot, asked.file.path);
    if (text.value?.asked !== asked) return;
    if (answer.kind === "text") text.value = { ...before, text: answer.text, place: answer.place, readAtMilliseconds: now(), isReading: false, problem: null };
    else text.value = { ...before, problem: answer.kind === "refused" ? answer.message : "This file is a picture now." };
  }

  return {
    text,
    sentText,
    picture,
    note,
    // Says if the last file that was asked, or its box, came from this place.
    isFor: (anchor: Anchor): boolean => (note.value ? anchorOf(note.value) : opening?.anchor) === anchor,
    open,
    openSent,
    tell,
    openOutside,
    outside,
    turn,
    readAgain,
    hideNote,
    forget,
    closeText: (): void => {
      text.value = null;
      sentText.value = null;
    },
    closePicture: (): void => void (picture.value = null),
    // Another conversation, whose bot can be another.
    leave: (): void => {
      forget();
      text.value = null;
      sentText.value = null;
      picture.value = null;
    },
  };
}
