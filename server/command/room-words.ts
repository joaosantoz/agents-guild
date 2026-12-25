import type { RoomAction, RoomAnswer, RoomMember } from "../../contract/room-command.ts";

type Writing = Extract<RoomAction, { readonly kind: "writeInRoom" }>;

export type AskedInRoom = RoomAction | (Omit<Writing, "kind" | "text"> & { readonly kind: "readRoomText" });

const idIn = (word: string | undefined): number | null => (word !== undefined && /^[1-9]\d{0,14}$/.test(word) ? Number(word) : null);

// A bot that means an option or the input would post this in the room.
const looksLikeOption = (text: string): boolean => /^(?:-|--?[a-z][\w-]*(?:=\S*)?)$/i.test(text);

export function roomActionOf([command, room, ...words]: readonly string[]): AskedInRoom | null {
  if (command === "list") return room === undefined ? { kind: "listRooms" } : null;
  if (command !== "write" || room === undefined) return null;
  const hasNumber = words.at(-2) === "--after";
  const after = hasNumber ? idIn(words.at(-1)) : null;
  const [text, ...others] = hasNumber ? words.slice(0, -2) : words;
  if (others.length || (hasNumber && after === null) || (text !== undefined && looksLikeOption(text))) return null;
  return text === undefined ? { kind: "readRoomText", room, after } : { kind: "writeInRoom", room, text, after };
}

const memberText = ({ name, isOn }: RoomMember) => `${name}${isOn ? "" : " (off, its call waits)"}`;

const reasons = {
  limit: "After three answers in a row, a bot calls nobody.",
  unknownTurn: "The app can't tell which message of the user or of a bot began this turn, so it can't count the answers.",
} as const;

export function roomText(answer: RoomAnswer): string {
  if (answer.kind === "ownRooms") return answer.rooms.map(({ name, members }) => `${name}: ${members.map((member) => `${member.name}${member.isOn ? "" : " (off)"}`).join(", ")}`).join("\n") || "You are in no room.";
  if (answer.kind === "alreadyInRoom") {
    const { message, createdAtMilliseconds } = answer;
    return `Message ${message}, of ${new Date(createdAtMilliseconds).toISOString()}, already says this. Nothing was saved. To write it again on purpose, add: --after ${message}`;
  }
  const { message, called, callsUser, notCalled, namesEveryone } = answer;
  const names = [...called.map(memberText), ...(callsUser ? ["the user"] : [])];
  return [
    `Message ${message} is in the room. ${names.length ? `It calls ${names.join(", ")}.` : "It calls nobody."}`,
    ...(notCalled ? [`Not called: ${notCalled.names.join(", ")}. ${reasons[notCalled.because]} The user can make the call on the page. To write to one bot, run: team message NAME`] : []),
    ...(namesEveryone ? ["Only the user can call @everyone. Write the names of the bots that you need."] : []),
  ].join("\n");
}
