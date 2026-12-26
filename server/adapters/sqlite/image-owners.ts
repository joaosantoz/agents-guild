import type { DatabaseSync } from "node:sqlite";
import type { AttachedSpace, ImageOwner } from "../../core/ports/images.ts";

// ?1 is a bot and ?2 is a room: one of them is null. A message to several bots is in the conversation of each one, and a thread is part of its room.
const inConversation = "select 1 from delivery join bot on bot.id = delivery.bot where delivery.message = message.id and delivery.room is null and";
const inRoom = "select 1 from room where room.id = message.room and";
const shows = (where: string) => `exists (select 1 from message_image join message on message.id = message_image.message where message_image.image = image.id and (${where}))`;
const isOwned = shows(`exists (${inConversation} bot.id = ?1) or exists (${inRoom} coalesce(room.parent, room.id) = ?2)`);
const isElsewhere = shows(`exists (${inConversation} bot.id is not ?1 and bot.removed_ms is null) or exists (${inRoom} coalesce(room.parent, room.id) is not ?2 and room.removed_ms is null)`);

const valuesOf = (owner: ImageOwner) => ("bot" in owner ? [owner.bot, null] : [null, owner.room]) as readonly [number | null, number | null];

export function spaceOf(database: DatabaseSync, owner: ImageOwner): AttachedSpace {
  const rows = database.prepare(`select name is not null as is_file, count(*) as count, sum(bytes) as bytes, count(*) filter (where not ${isElsewhere}) as only_here from image where deleted_ms is null and ${isOwned} group by is_file`).all(...valuesOf(owner));
  const countOf = (isFile: number) => {
    const row = rows.find((one) => one["is_file"] === isFile);
    return { count: Number(row?.["count"] ?? 0), bytes: Number(row?.["bytes"] ?? 0), onlyHere: Number(row?.["only_here"] ?? 0) };
  };
  const { count: images, ...ofImages } = countOf(0);
  const { count: files, ...ofFiles } = countOf(1);
  return { images, ...ofImages, files: { files, ...ofFiles } };
}

// Runs in the transaction that removes the owner. An image that another conversation or room shows stays. The files go after it.
export function deleteImagesOf(database: DatabaseSync, owner: ImageOwner, nowMilliseconds: number): void {
  database.prepare(`update image set deleted_ms = ?3 where deleted_ms is null and ${isOwned} and not ${isElsewhere}`).run(...valuesOf(owner), nowMilliseconds);
}
