type Marked = { readonly kind: "hidden" | "lookalike"; readonly text: string; readonly code: string };
export type Piece = { readonly kind: "text" | "tab" | "endSpaces"; readonly text: string } | Marked;
export type ShownCommand = { readonly lines: readonly (readonly Piece[])[]; readonly notices: readonly string[] };

// Each line and each mark is an element, and the time to draw them grows faster than their number.
export const mostLines = 1000;
export const mostMarks = 500;
const codesInNotice = 5;
const plain = /^[ -~]*$/;
const emoji = /^\p{RGI_Emoji}$/v;
const accented = /^[a-z](?:(?!\p{Default_Ignorable_Code_Point})\p{Mn})+$/iu;
// The blank of Braille is a symbol for Unicode, and nothing for who reads.
const hidden = /^[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Z}\p{Default_Ignorable_Code_Point}\u2800]$/u;
const graphemes = new Intl.Segmenter("en", { granularity: "grapheme" });

const codeOf = (character: string) => `U+${(character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}`;

// Some signs become a common letter when Unicode normalizes them, so a letter counts only as it is written.
function isAccented(grapheme: string): boolean {
  const apart = grapheme.normalize("NFD");
  const joined = grapheme.normalize("NFC");
  return accented.test(apart) && joined.length === 1 && (grapheme === apart || grapheme === joined);
}

function pieceOf(character: string): Piece {
  if (character === "\t") return { kind: "tab", text: character };
  if (plain.test(character)) return { kind: "text", text: character };
  return { kind: hidden.test(character) ? "hidden" : "lookalike", text: character, code: codeOf(character) };
}

function joinedTexts(pieces: readonly Piece[]): readonly Piece[] {
  return pieces.reduce<Piece[]>((joined, piece) => {
    const last = joined.at(-1);
    if (last?.kind === "text" && piece.kind === "text") joined[joined.length - 1] = { kind: "text", text: last.text + piece.text };
    else joined.push(piece);
    return joined;
  }, []);
}

// The joiner inside an emoji and the accent of a letter belong to what is seen.
function piecesOf(line: string): readonly Piece[] {
  if (plain.test(line)) return line ? [{ kind: "text", text: line }] : [];
  const pieces = [...graphemes.segment(line)].flatMap(({ segment }) => (emoji.test(segment) || isAccented(segment) ? [{ kind: "text", text: segment } as const] : [...segment].map(pieceOf)));
  return joinedTexts(pieces);
}

// A folder is one line, so a line break in its name is marked too.
export const shownPath = (path: string): readonly Piece[] => piecesOf(path);

// In a file, only what can't be seen or turns the text is marked: a letter of another alphabet is a common thing there.
export const shownFileLine = (line: string): readonly Piece[] => joinedTexts(piecesOf(line).map((piece) => (piece.kind === "hidden" ? piece : { kind: "text", text: piece.text })));

function lineOf(line: string): readonly Piece[] {
  const text = line.replace(/ +$/, "");
  return text === line ? piecesOf(line) : [...piecesOf(text), { kind: "endSpaces", text: line.slice(text.length) }];
}

export function hiddenNotice(count: number): readonly string[] {
  if (!count) return [];
  return [count === 1 ? "1 hidden character is marked above." : `${count} hidden characters are marked above.`];
}

function lookalikeNotice(marked: readonly Marked[]): readonly string[] {
  if (!marked.length) return [];
  const codes = [...new Set(marked.map(({ text, code }) => `${text} ${code}`))];
  const more = codes.length > codesInNotice ? ` and ${codes.length - codesInNotice} more` : "";
  const start = marked.length === 1 ? "1 character that can look like another is" : `${marked.length} characters that can look like others are`;
  return [`${start} marked above: ${codes.slice(0, codesInNotice).join(", ")}${more}.`];
}

const marksOf = (pieces: readonly Piece[]): number => pieces.reduce((count, { kind, text }) => count + (kind === "text" ? 0 : text.length), 0);

// A command that would block the page while it is drawn is never shown in part.
export function isTooLongToRead(command: string, folder: string): boolean {
  if (command.split("\n", mostLines + 1).length > mostLines) return true;
  return marksOf(command.split("\n").flatMap(lineOf)) + marksOf(shownPath(folder)) > mostMarks;
}

// Only a line feed ends a line in Bash. Any other sign that breaks lines is marked, and stays in its line.
export function shownCommand(command: string): ShownCommand {
  const lines = command.split("\n").map(lineOf);
  const marked = lines.flat().filter((piece): piece is Marked => piece.kind === "hidden" || piece.kind === "lookalike");
  return { lines, notices: [...hiddenNotice(marked.filter(({ kind }) => kind === "hidden").length), ...lookalikeNotice(marked.filter(({ kind }) => kind === "lookalike"))] };
}
