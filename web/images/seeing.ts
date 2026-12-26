import type { BotImages } from "../../contract/images.ts";
import type { BotView } from "../../contract/team.ts";
import { listText } from "../usage/names.ts";

type Seer = Pick<BotView, "name" | "agent" | "images"> & { readonly files?: BotImages };
// `blocked` lets nothing in, and `filesBlocked` no file that isn't an image. `held` lets them in, and nothing is sent with them. `note` only tells.
export type Seeing = { readonly blocked: string | null; readonly filesBlocked: string | null; readonly held: string | null; readonly filesHeld: string | null; readonly note: string | null };

const namesOf = (bots: readonly Seer[]) => listText(bots.map(({ name }) => name));

const folderText = "Files don't work in this team, because the path of its folder has a character that a message with files can't have.";

const heldText = (bots: readonly Seer[]) => (bots.length === 1 ? `${namesOf(bots)} sees images after you turn it off and on.` : `${namesOf(bots)} see images after you turn them off and on.`);

function blockedText(bots: readonly Seer[], blind: readonly Seer[]): string | null {
  const [first] = blind;
  if (bots.some(({ images }) => images === "folderRefused")) return folderText;
  if (!first || blind.length < bots.length) return null;
  return blind.length === 1 ? `${first.name} can't see images, because its agent is ${first.agent}.` : `${namesOf(blind)} can't see images.`;
}

const filesOf = ({ files, images }: Seer): BotImages => files ?? images;

// The server refuses a file when one of the bots that answer can't open it, also in a room.
function filesBlockedText(bots: readonly Seer[], room: readonly Seer[]): string | null {
  const blind = bots.filter((bot) => filesOf(bot) === "agentCannot");
  const [first] = blind;
  if (bots.some((bot) => filesOf(bot) === "folderRefused")) return folderText;
  if (!first) return null;
  const text = blind.length === 1 ? `${first.name} can't read files sent here, because its agent is ${first.agent}.` : `${namesOf(blind)} can't read files sent here.`;
  return room.some((bot) => filesOf(bot) === "seen") ? `${text} Call only other bots, or send it without files.` : text;
}

const filesHeldText = (bots: readonly Seer[]) => (bots.length === 1 ? `${namesOf(bots)} reads files sent here after you turn it off and on.` : `${namesOf(bots)} read files sent here after you turn them off and on.`);

// `bots` are the ones that receive the message, and `room` has every bot of the room.
export function seeingOf(bots: readonly Seer[], room: readonly Seer[] = []): Seeing {
  const blind = bots.filter(({ images }) => images === "agentCannot");
  const old = bots.filter(({ images }) => images === "afterOffAndOn");
  const blocked = blockedText(bots, blind);
  const filesBlocked = filesBlockedText(bots, room);
  if (blocked) return { blocked: filesBlocked ?? blocked, filesBlocked: filesBlocked ?? blocked, held: null, filesHeld: null, note: null };
  const oldForFiles = bots.filter((bot) => filesOf(bot) === "afterOffAndOn");
  return {
    blocked: null,
    filesBlocked,
    filesHeld: oldForFiles.length ? filesHeldText(oldForFiles) : null,
    held: old.length ? heldText(old) : null,
    note: blind.length ? `${namesOf(blind)} can't see images, and ${blind.length === 1 ? "receives" : "receive"} only the text.` : null,
  };
}
