import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import type { ImageRow, ImageStore, ImageType } from "../../core/ports/images.ts";
import { spaceOf } from "./image-owners.ts";

const types: readonly ImageType[] = ["image/png", "image/jpeg", "image/gif", "image/webp"];

function typeOf(value: unknown): ImageType {
  const type = types.find((known) => known === value);
  if (!type) throw new Error("An image has a type that this app doesn't know");
  return type;
}

export const imageOf = (row: Record<string, SQLOutputValue>): ImageRow => ({ id: String(row["id"]), type: typeOf(row["type"]), width: Number(row["width"]), height: Number(row["height"]), bytes: Number(row["bytes"]), sha256: String(row["sha256"]), isDeleted: row["deleted_ms"] !== null });

export function createImageStore(database: DatabaseSync): ImageStore {
  return {
    image: (id) => {
      const row = database.prepare("select * from image where id = ?").get(id);
      return row ? imageOf(row) : null;
    },
    add: ({ id, type, width, height, bytes }, sha256, nowMilliseconds) => void database.prepare("insert into image (id, type, width, height, bytes, sha256, created_ms) values (?, ?, ?, ?, ?, ?, ?)").run(id, type, width, height, bytes, sha256, nowMilliseconds),
    markDeleted: (id, nowMilliseconds) => void database.prepare("update image set deleted_ms = ? where id = ? and deleted_ms is null").run(nowMilliseconds, id),
    markDeletedIfUnsent: (id, nowMilliseconds) => Number(database.prepare("update image set deleted_ms = ? where id = ? and deleted_ms is null and not exists (select 1 from message_image where message_image.image = image.id)").run(nowMilliseconds, id).changes) > 0,
    spaceOf: (owner) => spaceOf(database, owner),
  };
}
