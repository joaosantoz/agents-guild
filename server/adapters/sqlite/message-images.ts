import { createHash } from "node:crypto";
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import { type AttachedRow, endingOf, type ImageRow, type ImagesRefusal, type LimitsOfAgents, type NewImages, type SentImage, type ShownAttached, type ShownFile, unfinishedCopy } from "../../core/ports/images.ts";
import { fileOf, imageOf, isFile } from "./images.ts";

type Row = Record<string, SQLOutputValue>;

export type MessageImages = {
  readonly of: (message: number) => readonly string[];
  readonly refusalOf: (images: readonly string[], files: readonly string[]) => ImagesRefusal | null;
  // The ones of these bots whose agent doesn't open a file. In a room, one of them is enough to refuse it.
  readonly filesRefusalOf: (bots: readonly number[], given: Pick<NewImages, "files" | "filesSeenBy">) => ImagesRefusal | null;
  // For a message that the bot already knows, so its copies stay as the bot left them.
  readonly withoutPaths: (message: number) => readonly SentImage[];
  // The ones of these bots that are open without the rule to read images.
  readonly waitingForRule: (bots: readonly number[], seenBy: readonly string[]) => readonly { readonly bot: number; readonly name: string }[];
  readonly blind: (bots: readonly number[], seenBy: readonly string[]) => readonly { readonly bot: number; readonly name: string }[];
  // The first ones of these bots, all with the same agent, that don't open one of the images.
  readonly beyondLimits: (bots: readonly number[], images: readonly string[], limitsOfAgents: LimitsOfAgents) => ImagesRefusal | null;
  readonly save: (message: number, images: readonly string[]) => void;
  // Puts a copy of each image in the folder of this bot, equal to what the user sent. Throws ImageNotCopied, and then the message has to wait.
  readonly place: (message: number, bot: number, session: number) => readonly SentImage[];
};

const query = "select message_image.message, message_image.position, image.* from message_image join image on image.id = message_image.image where message_image.message in (select value from json_each(?)) order by message_image.message, message_image.position";

export function shownImages(database: DatabaseSync, messages: readonly number[]): ReadonlyMap<number, ShownAttached> {
  if (!messages.length) return new Map();
  const rows = Map.groupBy(database.prepare(query).all(JSON.stringify(messages)), ({ message }) => Number(message));
  return new Map([...rows].map(([message, all]) => {
    const images = all.filter((row) => !isFile(row)).map(imageOf).map(({ sha256: _sha256, ...shown }) => shown);
    const files = all.filter(isFile).map((row): ShownFile => {
      const { sha256: _sha256, ending: _ending, ...shown } = fileOf(row);
      return { ...shown, position: Number(row["position"]) };
    });
    return [message, { ...(images.length && { images }), ...(files.length && { files }) }];
  }));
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
function isOwnCopy(path: string, { bytes, sha256 }: ImageRow | AttachedRow): boolean {
  const file = lstatSync(path, { throwIfNoEntry: false });
  if (!file?.isFile() || file.nlink > 1 || file.size !== bytes) return false;
  try {
    return createHash("sha256").update(readFileSync(path)).digest("hex") === sha256;
  } catch {
    // The bot can have taken the permission to read it.
    return false;
  }
}

const rowOf = (row: Row) => (isFile(row) ? fileOf(row) : imageOf(row));
const nameIn = (image: ImageRow | AttachedRow) => ("name" in image ? { name: image.name } : {});

export function createMessageImages(database: DatabaseSync, folder: string, fileReaders: readonly string[] = []): MessageImages {
  const saved = join(folder, "saved");

  function placeFile(image: ImageRow | AttachedRow, bot: number): string | null {
    const own = join(folder, "bots", String(bot));
    const path = join(own, `${image.id}${"name" in image ? `.${image.ending}` : endingOf[image.type]}`);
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

  function sentOf(image: ImageRow | AttachedRow, bot: number, readsImages: boolean): SentImage {
    const name = nameIn(image);
    if (image.isDeleted) return { path: null, because: "deleted", ...name };
    if (!readsImages) return { path: null, because: "notSeen", ...name };
    const path = placeFile(image, bot);
    return path === null ? { path, because: "notHere", ...name } : { path, ...name };
  }

  const botsWhere = (condition: string, bots: readonly number[], seenBy: readonly string[]) =>
    database
      .prepare(`select bot.id, bot.name from bot where bot.id in (select value from json_each(?1)) and ${condition} order by bot.id`)
      .all(JSON.stringify(bots), JSON.stringify(seenBy))
      .map((row: Row) => ({ bot: Number(row["id"]), name: String(row["name"]) }));

  const of = (message: number) => database.prepare("select image from message_image where message = ? order by position").all(message).map(({ image }) => String(image));

  return {
    of,
    refusalOf: (images, files) => {
      for (const id of images) {
        const ofFile = files.includes(id) ? ({ isFile: true } as const) : {};
        const row = database.prepare("select * from image where id = ?").get(id);
        if (!row || isFile(row) !== files.includes(id)) return { kind: "imageRefused", because: "notFound", ...ofFile };
        if (rowOf(row).isDeleted) return { kind: "imageRefused", because: "deleted", ...ofFile };
        if (!existsSync(join(saved, id))) return { kind: "imageRefused", because: "notHere", ...ofFile };
      }
      return null;
    },
    filesRefusalOf: (bots, { files = [], filesSeenBy = [] }) => {
      const without = files.length ? botsWhere("bot.agent not in (select value from json_each(?2))", bots, filesSeenBy) : [];
      return without.length ? { kind: "imagesNotSeen", because: "agent", isFile: true, bots: without } : null;
    },
    withoutPaths: (message) => database.prepare(query).all(JSON.stringify([message])).map((row) => ({ path: null, because: "notSeen", ...nameIn(rowOf(row)) })),
    waitingForRule: (bots, seenBy) => botsWhere("bot.agent in (select value from json_each(?2)) and exists (select 1 from session where session.bot = bot.id and session.ended_ms is null and session.reads_images = 0)", bots, seenBy),
    blind: (bots, seenBy) => botsWhere("bot.agent not in (select value from json_each(?2))", bots, seenBy),
    beyondLimits: (bots, images, limitsOfAgents) => {
      const given = images.flatMap((id) => database.prepare("select * from image where id = ?").all(id).map(rowOf));
      for (const [agent, limits] of Object.entries(limitsOfAgents)) {
        const beyond = given.find((one) => ("name" in one ? one.bytes > (limits.mostBytesOfFile?.[one.type] ?? Infinity) : !limits.types.includes(one.type) || one.bytes > limits.mostBytes));
        const reached = beyond ? botsWhere("bot.agent in (select value from json_each(?2))", bots, [agent]) : [];
        if (beyond && reached.length) return { kind: "imagesNotSeen", because: "limits", ...("name" in beyond && { isFile: true }), limits, bots: reached };
      }
      return null;
    },
    save: (message, images) => images.forEach((image, index) => void database.prepare("insert into message_image (message, position, image) values (?, ?, ?)").run(message, index + 1, image)),
    place: (message, bot, session) => {
      const rows = database.prepare(query).all(JSON.stringify([message]));
      if (!rows.length) return [];
      const readsImages = database.prepare("select reads_images from session where id = ?").get(session)?.["reads_images"] === 1;
      const readsFiles = readsImages && fileReaders.includes(String(database.prepare("select agent from bot where id = ?").get(bot)?.["agent"]));
      return rows.map((row) => sentOf(rowOf(row), bot, isFile(row) ? readsFiles : readsImages));
    },
  };
}
