import { createHash } from "node:crypto";
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import { endingOf, type ImageRow, type ImagesRefusal, type LimitsOfAgents, type SentImage, type ShownImage, unfinishedCopy } from "../../core/ports/images.ts";
import { imageOf } from "./images.ts";

type Row = Record<string, SQLOutputValue>;

export type MessageImages = {
  readonly of: (message: number) => readonly string[];
  readonly refusalOf: (images: readonly string[]) => ImagesRefusal | null;
  // The ones of these bots that are open without the rule to read images.
  readonly waitingForRule: (bots: readonly number[], seenBy: readonly string[]) => readonly { readonly bot: number; readonly name: string }[];
  readonly blind: (bots: readonly number[], seenBy: readonly string[]) => readonly { readonly bot: number; readonly name: string }[];
  // The first ones of these bots, all with the same agent, that don't open one of the images.
  readonly beyondLimits: (bots: readonly number[], images: readonly string[], limitsOfAgents: LimitsOfAgents) => ImagesRefusal | null;
  readonly save: (message: number, images: readonly string[]) => void;
  // Puts a copy of each image in the folder of this bot, equal to what the user sent. Throws ImageNotCopied, and then the message has to wait.
  readonly place: (message: number, bot: number, session: number) => readonly SentImage[];
};

const query = "select message_image.message, image.* from message_image join image on image.id = message_image.image where message_image.message in (select value from json_each(?)) order by message_image.message, message_image.position";

export function shownImages(database: DatabaseSync, messages: readonly number[]): ReadonlyMap<number, readonly ShownImage[]> {
  if (!messages.length) return new Map();
  const rows = Map.groupBy(database.prepare(query).all(JSON.stringify(messages)), ({ message }) => Number(message));
  return new Map([...rows].map(([message, images]) => [message, images.map(imageOf).map(({ sha256: _sha256, ...shown }) => shown)]));
}

export class ImageNotCopied extends Error {}

// A disk that can share the space of equal files does it, where Node has it. The bot can write in this folder, so a copy never goes through a link that is there.
const howToCopy = constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL;
const withAllInIt = { recursive: true, force: true };

export function copyTo(from: string, to: string): void {
  const unfinished = `${to}${unfinishedCopy.ofMessage}`;
  try {
    rmSync(unfinished, withAllInIt);
    copyFileSync(from, unfinished, howToCopy);
    renameSync(unfinished, to);
  } catch (error) {
    rmSync(unfinished, withAllInIt);
    throw error;
  }
}

// The bot can have changed its copy. An earlier version gave it a second name of the saved file, which isn't a copy.
function isOwnCopy(path: string, { bytes, sha256 }: ImageRow): boolean {
  const file = lstatSync(path, { throwIfNoEntry: false });
  if (!file?.isFile() || file.nlink > 1 || file.size !== bytes) return false;
  try {
    return createHash("sha256").update(readFileSync(path)).digest("hex") === sha256;
  } catch {
    // The bot can have taken the permission to read it.
    return false;
  }
}

export function createMessageImages(database: DatabaseSync, folder: string): MessageImages {
  const saved = join(folder, "saved");

  function placeFile(image: ImageRow, bot: number): string | null {
    const own = join(folder, "bots", String(bot));
    const path = join(own, `${image.id}${endingOf[image.type]}`);
    try {
      if (isOwnCopy(path, image)) return path;
      if (!existsSync(join(saved, image.id))) return null;
      mkdirSync(own, { recursive: true, mode: 0o700 });
      // Only a folder can't be replaced by a rename.
      if (lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) rmSync(path, { recursive: true });
      copyTo(join(saved, image.id), path);
      return path;
    } catch (error) {
      throw new ImageNotCopied(`The image ${image.id} couldn't be copied for the bot ${bot}`, { cause: error });
    }
  }

  function sentOf(image: ImageRow, bot: number, readsImages: boolean): SentImage {
    if (image.isDeleted) return { path: null, because: "deleted" };
    if (!readsImages) return { path: null, because: "notSeen" };
    const path = placeFile(image, bot);
    return path === null ? { path, because: "notHere" } : { path };
  }

  const botsWhere = (condition: string, bots: readonly number[], seenBy: readonly string[]) =>
    database
      .prepare(`select bot.id, bot.name from bot where bot.id in (select value from json_each(?1)) and ${condition} order by bot.id`)
      .all(JSON.stringify(bots), JSON.stringify(seenBy))
      .map((row: Row) => ({ bot: Number(row["id"]), name: String(row["name"]) }));

  const of = (message: number) => database.prepare("select image from message_image where message = ? order by position").all(message).map(({ image }) => String(image));

  return {
    of,
    refusalOf: (images) => {
      for (const id of images) {
        const row = database.prepare("select * from image where id = ? and name is null").get(id);
        if (!row) return { kind: "imageRefused", because: "notFound" };
        if (imageOf(row).isDeleted) return { kind: "imageRefused", because: "deleted" };
        if (!existsSync(join(saved, id))) return { kind: "imageRefused", because: "notHere" };
      }
      return null;
    },
    waitingForRule: (bots, seenBy) => botsWhere("bot.agent in (select value from json_each(?2)) and exists (select 1 from session where session.bot = bot.id and session.ended_ms is null and session.reads_images = 0)", bots, seenBy),
    blind: (bots, seenBy) => botsWhere("bot.agent not in (select value from json_each(?2))", bots, seenBy),
    beyondLimits: (bots, images, limitsOfAgents) => {
      const given = images.flatMap((id) => database.prepare("select * from image where id = ? and name is null").all(id).map(imageOf));
      for (const [agent, limits] of Object.entries(limitsOfAgents)) {
        const isOpened = given.every(({ type, bytes }) => limits.types.includes(type) && bytes <= limits.mostBytes);
        const reached = isOpened ? [] : botsWhere("bot.agent in (select value from json_each(?2))", bots, [agent]);
        if (reached.length) return { kind: "imagesNotSeen", because: "limits", limits, bots: reached };
      }
      return null;
    },
    save: (message, images) => images.forEach((image, index) => void database.prepare("insert into message_image (message, position, image) values (?, ?, ?)").run(message, index + 1, image)),
    place: (message, bot, session) => {
      const rows = database.prepare(query).all(JSON.stringify([message]));
      if (!rows.length) return [];
      const readsImages = database.prepare("select reads_images from session where id = ?").get(session)?.["reads_images"] === 1;
      return rows.map((row) => sentOf(imageOf(row), bot, readsImages));
    },
  };
}
