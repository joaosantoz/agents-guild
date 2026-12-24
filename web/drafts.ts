export type Draft = { readonly text: string; readonly request: string | null };
export type DraftOwner = { readonly team: string; readonly kind: "bot" | "room"; readonly id: number };
export type LiveOwners = { readonly team: string; readonly bots: readonly number[]; readonly rooms: readonly number[] | null };
type KeyChange = { readonly key: string | null; readonly oldValue: string | null; readonly newValue: string | null };
export type KeptDraft = ReturnType<typeof keptDraft>;

export const notKeptText = "The browser didn't keep this text. It is lost if the page closes.";

const prefix = "agents-guild.draft.";
const oldRoomPrefix = "agents-guild.room-draft.";
const otherTeamsKeptForMilliseconds = 30 * 24 * 60 * 60 * 1000;
const empty: Draft = { text: "", request: null };

const keyOf = ({ team, kind, id }: DraftOwner) => `${prefix}${team}.${kind}.${id}`;

function parsed(raw: string | null): (Draft & { readonly changedAtMilliseconds: number }) | null {
  try {
    const { text, request, changedAtMilliseconds } = JSON.parse(raw ?? "null") ?? {};
    const isDraft = typeof text === "string" && (request === null || typeof request === "string") && typeof changedAtMilliseconds === "number";
    return isDraft ? { text, request, changedAtMilliseconds } : null;
  } catch {
    return null;
  }
}

function attempt<Result>(work: () => Result, otherwise: Result): Result {
  try {
    return work();
  } catch {
    return otherwise;
  }
}

export function keptDraft(owner: DraftOwner, storage: () => Storage, now: () => number, onKept: (isKept: boolean) => void) {
  const key = keyOf(owner);
  let mine = attempt(() => storage().getItem(key), null);
  const { text, request } = parsed(mine) ?? empty;
  const first: Draft = { text, request };
  let current = first;

  const dropMine = () => attempt(() => {
    if (mine !== null && storage().getItem(key) === mine) storage().removeItem(key);
  }, undefined);

  const keep = (draft: Draft): void => {
    current = draft;
    const next = JSON.stringify({ ...draft, changedAtMilliseconds: now() });
    const isKept = attempt(() => {
      if (draft.text) storage().setItem(key, next);
      else storage().removeItem(key);
      return true;
    }, false);
    if (!isKept) dropMine();
    mine = isKept && draft.text ? next : null;
    onKept(isKept || !draft.text);
  };

  return {
    first,
    keep,
    followOtherTab: (change: KeyChange): void => {
      const isRemoved = change.key === key && change.newValue === null && attempt(() => storage().getItem(key), null) === null;
      if (isRemoved && parsed(change.oldValue)?.text !== current.text) keep(current);
    },
    drop: (): void => {
      current = empty;
      dropMine();
      mine = null;
      onKept(true);
    },
  };
}

export function dropOldDrafts({ team, bots, rooms }: LiveOwners, storage: () => Storage, nowMilliseconds: number): void {
  const own = `${prefix}${team}.`;
  const live = new Set([...bots.map((id) => keyOf({ team, kind: "bot", id })), ...(rooms ?? []).map((id) => keyOf({ team, kind: "room", id }))]);
  const isOld = (key: string, raw: string | null): boolean => {
    if (!key.startsWith(own)) return nowMilliseconds - (parsed(raw)?.changedAtMilliseconds ?? 0) > otherTeamsKeptForMilliseconds;
    return !live.has(key) && (rooms !== null || !key.startsWith(`${own}room.`));
  };
  attempt(() => {
    const kept = storage();
    Array.from({ length: kept.length }, (_, index) => kept.key(index) ?? "")
      .filter((key) => key.startsWith(oldRoomPrefix) || (key.startsWith(prefix) && isOld(key, kept.getItem(key))))
      .forEach((key) => kept.removeItem(key));
  }, undefined);
}
