export type Draft = { readonly text: string; readonly id: string };

type Storage_ = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const keyOf = (room: number) => `agents-guild.room-draft.${room}`;

export function storedDraft(room: number, storage: Storage_, newId: () => string): Draft {
  try {
    const stored: unknown = JSON.parse(storage.getItem(keyOf(room)) ?? "null");
    const { text, id } = (stored ?? {}) as Partial<Draft>;
    if (typeof text === "string" && typeof id === "string") return { text, id };
  } catch {
    storage.removeItem(keyOf(room));
  }
  return { text: "", id: newId() };
}

export function written(room: number, draft: Draft, text: string, storage: Storage_, newId: () => string): Draft {
  if (text === draft.text) return draft;
  const next = { text, id: newId() };
  if (text) storage.setItem(keyOf(room), JSON.stringify(next));
  else storage.removeItem(keyOf(room));
  return next;
}

export function saved(room: number, current: Draft, sent: Draft, storage: Storage_, newId: () => string): Draft {
  if (current.id !== sent.id) return current;
  storage.removeItem(keyOf(room));
  return { text: "", id: newId() };
}
