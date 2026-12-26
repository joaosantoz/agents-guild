import { copyFileSync, existsSync, linkSync, mkdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import { endingOf, type ImageRow, type ImagesRefusal, type SentImage, type ShownImage } from "../../core/ports/images.ts";
import { imageOf } from "./images.ts";

type Row = Record<string, SQLOutputValue>;

export type MessageImages = {
  readonly of: (message: number) => readonly string[];
  readonly refusalOf: (images: readonly string[]) => ImagesRefusal | null;
  // The ones of these bots that are open without the rule to read images.
  readonly waitingForRule: (bots: readonly number[], seenBy: readonly string[]) => readonly { readonly bot: number; readonly name: string }[];
  readonly blind: (bots: readonly number[], seenBy: readonly string[]) => readonly { readonly bot: number; readonly name: string }[];
  readonly save: (message: number, images: readonly string[]) => void;
  // Puts each image in the folder that only this bot reads. The message goes also when one can't be there.
  readonly place: (message: number, bot: number, session: number) => readonly SentImage[];
};

const query = "select message_image.message, image.* from message_image join image on image.id = message_image.image where message_image.message in (select value from json_each(?)) order by message_image.message, message_image.position";

export function shownImages(database: DatabaseSync, messages: readonly number[]): ReadonlyMap<number, readonly ShownImage[]> {
  if (!messages.length) return new Map();
  const rows = Map.groupBy(database.prepare(query).all(JSON.stringify(messages)), ({ message }) => Number(message));
  return new Map([...rows].map(([message, images]) => [message, images.map(imageOf).map(({ sha256: _sha256, ...shown }) => shown)]));
}

function link(from: string, to: string): void {
  try {
    linkSync(from, to);
  } catch {
    // Some disks don't have two names for a file.
    copyFileSync(from, `${to}.part`);
    renameSync(`${to}.part`, to);
  }
}

export function createMessageImages(database: DatabaseSync, folder: string): MessageImages {
  const saved = join(folder, "saved");

  // A second name of the same file takes no space, and the file can't change after it is saved.
  function placeFile({ id, type }: ImageRow, bot: number): string | null {
    const own = join(folder, "bots", String(bot));
    const path = join(own, `${id}${endingOf[type]}`);
    if (existsSync(path)) return path;
    try {
      mkdirSync(own, { recursive: true, mode: 0o700 });
      link(join(saved, id), path);
      return path;
    } catch {
      return null;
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
        const row = database.prepare("select * from image where id = ?").get(id);
        if (!row) return { kind: "imageRefused", because: "notFound" };
        if (imageOf(row).isDeleted) return { kind: "imageRefused", because: "deleted" };
        if (!existsSync(join(saved, id))) return { kind: "imageRefused", because: "notHere" };
      }
      return null;
    },
    waitingForRule: (bots, seenBy) => botsWhere("bot.agent in (select value from json_each(?2)) and exists (select 1 from session where session.bot = bot.id and session.ended_ms is null and session.reads_images = 0)", bots, seenBy),
    blind: (bots, seenBy) => botsWhere("bot.agent not in (select value from json_each(?2))", bots, seenBy),
    save: (message, images) => images.forEach((image, index) => void database.prepare("insert into message_image (message, position, image) values (?, ?, ?)").run(message, index + 1, image)),
    place: (message, bot, session) => {
      const rows = database.prepare(query).all(JSON.stringify([message]));
      if (!rows.length) return [];
      const readsImages = database.prepare("select reads_images from session where id = ?").get(session)?.["reads_images"] === 1;
      return rows.map((row) => sentOf(imageOf(row), bot, readsImages));
    },
  };
}
