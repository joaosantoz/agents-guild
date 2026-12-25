import { cardKinds, places, priorities } from "../ports/board.ts";
import { categoryNameOf, isValidCategoryName } from "../ports/categories.ts";
import { hiddenCharacter, isValidName, isValidRoomName, normalName } from "../ports/names.ts";
import { longestDescription } from "../ports/store.ts";
import type { FileAuthor, FileChange, FileField, FilePerson, TeamFile } from "../ports/team-file.ts";
import { bytesOf, hasControls, longestText } from "../text.ts";
import { epicNameOf, longestCardText, longestEpicName, longestTitle, problemWithLongText, problemWithTitle } from "./board.ts";
import { longestCheck, problemWithCheck } from "./card-checks.ts";
import { createFileProblems, date, flag, listOf, numberFrom, objectOf, oneOf, orNull, textWith } from "./file-readers.ts";
import type { FileProblem, FileProblems, Reader } from "./file-readers.ts";
import { problemWithNote } from "./notes.ts";
import { checkTeamFile } from "./team-file-links.ts";

export const teamFileFormat = "agents-guild-team";
export const teamFileVersion = 1;
export const largestTeamFile = 64 * 1024 * 1024;

export type TeamFileRead = { readonly kind: "read"; readonly file: TeamFile } | { readonly kind: "refused"; readonly problems: readonly FileProblem[]; readonly total: number };

// Of a project and its prefix.
export const longestLine = 100;
const longestPath = 4096;
const largestNumber = 999_999_999_999_999;
const [quote, backslash, colon] = [0x22, 0x5c, 0x3a];

const lineUpTo = (longest: number): Reader<string> =>
  textWith((text) => {
    if (text === "" || text !== text.trim()) return "is empty, or has a space at one end";
    if (hiddenCharacter.test(text)) return "has a character that can't be seen";
    return [...text].length > longest ? `has more than ${longest} characters` : null;
  });
const line = lineUpTo(longestLine);

const nameWith = (isValid: (name: string) => boolean, asSaved: (name: string) => string): Reader<string> => textWith((name) => (isValid(name) && asSaved(name) === name ? null : "isn't a name that the page accepts"));
const botName = nameWith(isValidName, normalName);
const roomName = nameWith(isValidRoomName, normalName);
const categoryName = nameWith(isValidCategoryName, categoryNameOf);

const lineProblems = { empty: "is empty", invisibleCharacter: "has a character that can't be seen", controlCharacter: "has a control character" } as const;
const titleWith = (longest: number, asSaved: (text: string) => string): Reader<string> =>
  textWith((text) => {
    const problem = problemWithTitle(text)?.problem;
    if (problem && problem !== "tooLong") return lineProblems[problem];
    if (problem || [...text].length > longest) return `has more than ${longest} characters`;
    return asSaved(text) === text ? null : "isn't written as the page saves it";
  });
const title = titleWith(longestTitle, (text) => text);
const epicName = titleWith(longestEpicName, epicNameOf);

const longText = (field: "details" | "comment"): Reader<string> =>
  textWith((text) => {
    const problem = problemWithLongText(field, text)?.problem;
    if (!problem) return null;
    return problem === "tooLong" ? `has more than ${longestCardText} bytes` : lineProblems[problem];
  });
const details = longText("details");
const comment = longText("comment");

const messageText = textWith((text) => {
  if (text.trim() === "") return "is empty";
  if (hasControls(text)) return "has a control character";
  return bytesOf(text) > longestText ? `has more than ${longestText} bytes` : null;
});
const description = textWith((text) => {
  if (hasControls(text)) return "has a control character";
  return [...text].length > longestDescription ? `has more than ${longestDescription} characters` : null;
});
const noteText = textWith((text) => (text === text.trim() && problemWithNote(text) === null ? null : "isn't a note that the page accepts"));
const command = textWith((text) => {
  const problem = problemWithCheck(text);
  if (problem === null) return null;
  return problem === "tooLong" ? `has more than ${longestCheck} characters` : { empty: "is empty", hiddenCharacter: "has a character that can't be seen" }[problem];
});
const folder = textWith((path) => {
  if (hiddenCharacter.test(path)) return "has a character that can't be seen";
  if (bytesOf(path) > longestPath) return `has more than ${longestPath} bytes`;
  const isWhole = path.startsWith("/") && path.slice(1).split("/").every((part) => part !== "" && part !== "." && part !== "..");
  return isWhole ? null : 'isn\'t a whole path, without "." or ".." and without "/" at the end';
});

const readAuthor = (value: unknown, place: string, problems: FileProblems): FileAuthor | undefined => {
  if (value === "user" || value === "app") return { kind: value };
  const bot = line(value, place, problems);
  return bot === undefined ? undefined : { kind: "bot", bot };
};
const person: Reader<FilePerson> = (value, place, problems) => {
  const author = readAuthor(value, place, problems);
  return author?.kind === "app" ? void problems.add(place, "can't be the app") : author;
};
const botId: Reader<string> = (value, place, problems) => (value === "user" || value === "app" ? void problems.add(place, "can't be user or app, which are authors") : line(value, place, problems));

const project = objectOf({ id: line, name: line, cardPrefix: line, lastCard: numberFrom(0, largestNumber), categories: listOf(objectOf({ name: categoryName, bots: listOf(line) })) });
const bot = objectOf({
  id: botId,
  project: line,
  name: botName,
  agent: line,
  folder,
  description,
  createdAt: date,
  removedAt: orNull(date),
  model: orNull(objectOf({ name: lineUpTo(200), effort: lineUpTo(20) })),
  class: orNull(lineUpTo(40)),
  color: orNull(lineUpTo(40)),
});
const epic = objectOf({ id: line, project: line, name: epicName, createdAt: date });

const change = { at: date, author: readAuthor };
const place = oneOf(places);
const editedValues: Readonly<Record<FileField, Reader<string | null>>> = { title: orNull(title), details: orNull(details), doneWhen: orNull(details), priority: orNull(oneOf(priorities)), type: orNull(oneOf(cardKinds)) };
const editedField = oneOf(["title", "details", "doneWhen", "priority", "type"]);
const anyValue: Reader<unknown> = (value) => (value === undefined ? undefined : { value });
const editedShape = objectOf({ ...change, kind: oneOf(["edited"]), field: editedField, from: anyValue, to: anyValue });
const edited: Reader<FileChange> = (value, at, problems) => {
  const shape = editedShape(value, at, problems);
  if (!shape) return undefined;
  const reader = editedValues[shape.field];
  return objectOf({ ...change, kind: oneOf(["edited"]), field: editedField, from: reader, to: reader })(value, at, problems);
};
const changes: Readonly<Record<FileChange["kind"], Reader<FileChange>>> = {
  created: objectOf({ ...change, kind: oneOf(["created"]) }),
  ordered: objectOf({ ...change, kind: oneOf(["ordered"]) }),
  comment: objectOf({ ...change, kind: oneOf(["comment"]), text: comment }),
  approval: objectOf({ ...change, kind: oneOf(["approval"]), isApproved: flag, reason: orNull(comment) }),
  moved: objectOf({ ...change, kind: oneOf(["moved"]), from: orNull(place), to: place }),
  assigned: objectOf({ ...change, kind: oneOf(["assigned"]), from: orNull(line), to: orNull(line) }),
  edited,
};
const changeKind = oneOf(["created", "ordered", "comment", "approval", "moved", "assigned", "edited"]);
const historyLine: Reader<FileChange> = (value, at, problems) => {
  const given: unknown = typeof value === "object" && value !== null && "kind" in value ? value.kind : undefined;
  const kind = changeKind(given, `${at}.kind`, problems);
  return kind && changes[kind](value, at, problems);
};

const card = objectOf({
  project: line,
  number: numberFrom(1, largestNumber),
  title,
  details,
  doneWhen: details,
  column: place,
  priority: orNull(oneOf(priorities)),
  type: orNull(oneOf(cardKinds)),
  bot: orNull(line),
  createdBy: orNull(line),
  ideaOf: orNull(line),
  epic: orNull(line),
  waitsFor: listOf(numberFrom(1, largestNumber)),
  check: orNull(objectOf({ command, folder, allowsWorktree: flag })),
  history: listOf(historyLine),
  runs: listOf(objectOf({ bot: line, state: oneOf(["open", "done", "notFinished", "failed", "interrupted", "cancelled"]), result: orNull(comment), reason: orNull(comment), startedAt: date, endedAt: orNull(date) })),
});
const room = objectOf({ id: line, project: line, name: roomName, createdAt: date, removedAt: orNull(date), bots: listOf(line) });
const message = objectOf({ id: line, author: readAuthor, room: orNull(line), to: orNull(listOf(objectOf({ bot: line, isDelivered: flag }))), text: messageText, createdAt: date, quotes: orNull(line) });
const note = objectOf({ project: line, author: person, text: noteText, isDecision: flag, createdAt: date, removedAt: orNull(date), removedBy: orNull(person) });

const team = objectOf({
  format: oneOf([teamFileFormat]),
  version: numberFrom(teamFileVersion, teamFileVersion),
  projects: listOf(project),
  bots: listOf(bot),
  epics: listOf(epic),
  cards: listOf(card),
  rooms: listOf(room),
  messages: listOf(message),
  notes: listOf(note),
  leftOut: listOf(objectOf({ kind: line, count: numberFrom(1, largestNumber), why: lineUpTo(300) })),
});

const refusedWhole = (problem: string): TeamFileRead => ({ kind: "refused", problems: [{ place: "", problem }], total: 1 });

function fieldsIn(root: unknown): number {
  const left = [root];
  let count = 0;
  while (left.length > 0) {
    const value = left.pop();
    if (typeof value !== "object" || value === null) continue;
    const inside: readonly unknown[] = Object.values(value);
    if (!Array.isArray(value)) count += inside.length;
    for (const item of inside) left.push(item);
  }
  return count;
}

// The text is a valid JSON, so a colon outside a text always follows the name of a field.
function fieldsWrittenIn(text: string): number {
  let count = 0;
  let isInText = false;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (isInText && code === backslash) index += 1;
    if (code === quote) isInText = !isInText;
    if (code === colon && !isInText) count += 1;
  }
  return count;
}

// JSON.parse keeps only the last of two fields with the same name, so the other one would be lost in silence.
const hasFieldTwice = (text: string, value: unknown): boolean => fieldsWrittenIn(text) !== fieldsIn(value);

function parsed(bytes: Uint8Array): { readonly text: string; readonly value: unknown } | null {
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return { text, value: JSON.parse(text) };
  } catch {
    return null;
  }
}

const headOf = (value: unknown): { readonly format: unknown; readonly version: unknown } => ({ format: undefined, version: undefined, ...(typeof value === "object" ? value : null) });

// Changes nothing. A problem says its place in the file, and never what a text says.
export function readTeamFile(bytes: Uint8Array): TeamFileRead {
  if (bytes.length > largestTeamFile) return refusedWhole(`The file has more than ${largestTeamFile / 1024 / 1024} MB.`);
  const json = parsed(bytes);
  if (!json) return refusedWhole("The file isn't a whole JSON in UTF-8. It may have been cut.");
  const { format, version } = headOf(json.value);
  if (format !== teamFileFormat) return refusedWhole(`The file isn't a team: its "format" must be "${teamFileFormat}".`);
  if (version !== teamFileVersion) return refusedWhole(`This version of the app reads only the version ${teamFileVersion} of the format.`);
  if (hasFieldTwice(json.text, json.value)) return refusedWhole("An object of the file has the same field twice.");
  const problems = createFileProblems();
  const file = team(json.value, "", problems);
  // A reference to something that was refused would only repeat the same problem.
  if (file && problems.found().total === 0) checkTeamFile(file, problems);
  const found = problems.found();
  return file && found.total === 0 ? { kind: "read", file } : { kind: "refused", ...found };
}

