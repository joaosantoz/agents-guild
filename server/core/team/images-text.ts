import { type LimitsOfAgents, mostImages, type SentImage } from "../ports/images.ts";
import { problemWithReply } from "./quote-text.ts";
import { bytesOf, cleaned, longestText, problemWithText } from "./text.ts";

const introduction = "The message has these images. Open each file before you answer.\n";
const missing = {
  deleted: "deleted by the user",
  notHere: "not on this computer",
  notSeen: "you can't open images in this terminal",
} as const;

// A path is never alone in a line: Claude Code takes such a line for an image that was pasted, and removes it from the text.
export function imagesPartOf(images: readonly SentImage[]): string {
  const lines = images.map((image) => (image.path === null ? `<guild-image missing="${missing[image.because]}"/>\n` : `<guild-image file="${image.path}"/>\n`));
  return `${images.some(({ path }) => path !== null) ? introduction : ""}${lines.join("")}`;
}

// These have a meaning in the rule that lets the agent read the folder, or in the mark of the image.
const refusedInPath = /["&<>[\]\\\p{Cc}]/u;

export type ImagesView = "seen" | "afterOffAndOn" | "agentCannot" | "folderRefused";

export type ImageRules = {
  // The agents that can open an image. Without one, no bot sees images.
  readonly seenBy: readonly string[];
  readonly limitsOfAgents: LimitsOfAgents;
  readonly folderOf: (bot: number) => string | null;
  readonly viewOf: (agent: string, session: { readonly readsImages: boolean } | null) => ImagesView;
  readonly problemWith: (message: MessageToCheck) => string | null;
};

export type MessageToCheck = { readonly text: string; readonly quoted?: number | null; readonly images?: readonly string[] };

export function createImageRules(folder: string, agents: readonly string[], limitsOfAgents: LimitsOfAgents = {}): ImageRules {
  const isAccepted = !refusedInPath.test(folder);
  const longestPart = (count: number) => bytesOf(imagesPartOf(Array.from({ length: count }, () => ({ path: `${folder}/${Number.MAX_SAFE_INTEGER}/${"0".repeat(36)}.webp` }))));

  return {
    seenBy: isAccepted ? agents : [],
    limitsOfAgents,
    folderOf: (bot) => (isAccepted ? `${folder}/${bot}` : null),
    viewOf: (agent, session) => {
      if (!agents.includes(agent)) return "agentCannot";
      if (!isAccepted) return "folderRefused";
      return session && !session.readsImages ? "afterOffAndOn" : "seen";
    },
    problemWith: ({ text, quoted, images = [] }) => {
      const isOnlyImages = images.length > 0 && text.trim() === "";
      const problem = isOnlyImages ? null : problemWithText(text);
      if (problem) return problem;
      if (images.length > mostImages) return `A message can have ${mostImages} images.`;
      if (images.length && !isAccepted) return 'The path of the folder of the team has a character that a message with images can\'t have: " & < > [ ] or \\.';
      const bytesOfImages = images.length ? longestPart(images.length) : 0;
      if (quoted) return problemWithReply(text, bytesOfImages);
      const bytes = bytesOf(cleaned(text));
      return bytes + bytesOfImages > longestText ? `The message has ${bytes} bytes, and with its images the limit is ${longestText - bytesOfImages}. Write the content in a file and send its path.` : null;
    },
  };
}
