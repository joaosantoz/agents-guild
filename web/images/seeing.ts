import type { BotView } from "../../contract/team.ts";
import { listText } from "../usage/names.ts";

type Seer = Pick<BotView, "name" | "agent" | "images">;
// `blocked` lets no image in. `held` lets them in, and nothing is sent with them. `note` only tells.
export type Seeing = { readonly blocked: string | null; readonly held: string | null; readonly note: string | null };

const namesOf = (bots: readonly Seer[]) => listText(bots.map(({ name }) => name));

const folderText = "Images don't work in this team, because the path of its folder has a character that a message with images can't have.";

const heldText = (bots: readonly Seer[]) => (bots.length === 1 ? `${namesOf(bots)} sees images after you turn it off and on.` : `${namesOf(bots)} see images after you turn them off and on.`);

function blockedText(bots: readonly Seer[], blind: readonly Seer[]): string | null {
  const [first] = blind;
  if (bots.some(({ images }) => images === "folderRefused")) return folderText;
  if (!first || blind.length < bots.length) return null;
  return blind.length === 1 ? `${first.name} can't see images, because its agent is ${first.agent}.` : `${namesOf(blind)} can't see images.`;
}

// `bots` are the ones that receive the message.
export function seeingOf(bots: readonly Seer[]): Seeing {
  const blind = bots.filter(({ images }) => images === "agentCannot");
  const old = bots.filter(({ images }) => images === "afterOffAndOn");
  const blocked = blockedText(bots, blind);
  if (blocked) return { blocked, held: null, note: null };
  return {
    blocked: null,
    held: old.length ? heldText(old) : null,
    note: blind.length ? `${namesOf(blind)} can't see images, and ${blind.length === 1 ? "receives" : "receive"} only the text.` : null,
  };
}
