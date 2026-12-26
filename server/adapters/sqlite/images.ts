import type { DatabaseSync, SQLOutputValue } from "node:sqlite";
import type { AttachedRow, AttachedType, ImageRow, ImageStore, ImageType } from "../../core/ports/images.ts";
import { spaceOf } from "./image-owners.ts";

const types: readonly ImageType[] = ["image/png", "image/jpeg", "image/gif", "image/webp"];

const fileTypes: readonly AttachedType[] = ["text/plain", "application/pdf"];

function typeIn<Type extends string>(known: readonly Type[], value: unknown): Type {
  const type = known.find((one) => one === value);
  if (!type) throw new Error("An image has a type that this app doesn't know");
  return type;
}

export const imageOf = (row: Record<string, SQLOutputValue>): ImageRow => ({ id: String(row["id"]), type: typeIn(types, row["type"]), width: Number(row["width"]), height: Number(row["height"]), bytes: Number(row["bytes"]), sha256: String(row["sha256"]), isDeleted: row["deleted_ms"] !== null });

export const isFile = (row: Record<string, SQLOutputValue>): boolean => row["name"] !== null;

export const fileOf = (row: Record<string, SQLOutputValue>): AttachedRow => ({ id: String(row["id"]), type: typeIn(fileTypes, row["type"]), name: String(row["name"]), ending: String(row["ending"]), bytes: Number(row["bytes"]), sha256: String(row["sha256"]), isDeleted: row["deleted_ms"] !== null });

export function createImageStore(database: DatabaseSync): ImageStore {
  return {
    image: (id) => {
      const row = database.prepare("select * from image where id = ?").get(id);
      if (!row) return null;
      return isFile(row) ? fileOf(row) : imageOf(row);
    },
    add: (added, sha256, nowMilliseconds) => {
      const { width, height, name, ending } = "name" in added ? { ...added, width: null, height: null } : { ...added, name: null, ending: null };
      database.prepare("insert into image (id, type, width, height, name, ending, bytes, sha256, created_ms) values (?, ?, ?, ?, ?, ?, ?, ?, ?)").run(added.id, added.type, width, height, name, ending, added.bytes, sha256, nowMilliseconds);
    },
    markDeleted: (id, nowMilliseconds) => void database.prepare("update image set deleted_ms = ? where id = ? and deleted_ms is null").run(nowMilliseconds, id),
    markDeletedIfUnsent: (id, nowMilliseconds) => Number(database.prepare("update image set deleted_ms = ? where id = ? and deleted_ms is null and not exists (select 1 from message_image where message_image.image = image.id)").run(nowMilliseconds, id).changes) > 0,
    spaceOf: (owner) => spaceOf(database, owner),
  };
}
