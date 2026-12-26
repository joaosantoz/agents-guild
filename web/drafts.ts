import { type DraftPiece, draftImagesIn } from "./images/attached.ts";
import { type Quoted, quoteIn } from "./quote.ts";

export type Draft = { readonly text: string; readonly request: string | null; readonly quote?: Quoted; readonly images?: readonly DraftPiece[] };
type TeamOwner = { readonly team: string; readonly kind: "bot" | "room" | "thread"; readonly id: number };
type TerminalOwner = { readonly kind: "terminal"; readonly address: string; readonly createdAtMilliseconds: number };
export type DraftOwner = TeamOwner | TerminalOwner;
export type LiveOwners = { readonly team: string; readonly bots: readonly number[]; readonly rooms: readonly number[] | null };
export type KeyChange = { readonly key: string | null; readonly oldValue: string | null; readonly newValue: string | null };
export type KeptDraft = ReturnType<typeof keptDraft>;

export const notKeptText = "The browser didn't keep this text. It is lost if the page closes.";

const prefix = "agents-guild.draft.";
const oldRoomPrefix = "agents-guild.room-draft.";
const othersKeptForMilliseconds = 30 * 24 * 60 * 60 * 1000;
const empty: Draft = { text: "", request: null };

const keyOf = (owner: DraftOwner) => prefix + (owner.kind === "terminal" ? `terminal.${owner.address} ${owner.createdAtMilliseconds}` : `${owner.team}.${owner.kind}.${owner.id}`);

const hasContent = ({ text, images }: Draft): boolean => text !== "" || Boolean(images?.length);

const isSame = (one: Draft | null, other: Draft): boolean => one?.text === other.text && String(one.images?.map(({ id }) => id) ?? "") === String(other.images?.map(({ id }) => id) ?? "");

function parsed(raw: string | null): (Draft & { readonly changedAtMilliseconds: number }) | null {
  try {
    const { text, request, quote: saved, images: savedImages, changedAtMilliseconds } = JSON.parse(raw ?? "null") ?? {};
    const isDraft = typeof text === "string" && (request === null || typeof request === "string") && typeof changedAtMilliseconds === "number";
    const quote = quoteIn(saved);
    const images = draftImagesIn(savedImages);
    return isDraft ? { text, request, ...(quote && { quote }), ...(images.length && { images }), changedAtMilliseconds } : null;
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
  const { text, request, quote, images } = parsed(mine) ?? empty;
  const first: Draft = { text, request, ...(quote && { quote }), ...(images && { images }) };
  let current = first;

  const dropMine = () => attempt(() => {
    if (mine !== null && storage().getItem(key) === mine) storage().removeItem(key);
  }, undefined);

  const keep = (draft: Draft): void => {
    current = draft;
    const next = JSON.stringify({ ...draft, changedAtMilliseconds: now() });
    const isKept = attempt(() => {
      if (hasContent(draft)) storage().setItem(key, next);
      else storage().removeItem(key);
      return true;
    }, false);
    if (!isKept) dropMine();
    mine = isKept && hasContent(draft) ? next : null;
    onKept(isKept || !hasContent(draft));
  };

  return {
    first,
    keep,
    keepIfMine: (draft: Draft): void => {
      if (mine !== null && attempt(() => storage().getItem(key), null) === mine) keep(draft);
    },
    adoptSameText: (change: KeyChange): Draft | null => {
      const changed = change.key === key ? parsed(change.newValue) : null;
      if (!changed || changed.text !== current.text) return null;
      if (changed.request === null && current.request !== null && current.request !== parsed(change.oldValue)?.request) return null;
      mine = change.newValue;
      current = { text: changed.text, request: changed.request };
      return current;
    },
    followOtherTab: (change: KeyChange): void => {
      const isRemoved = change.key === key && change.newValue === null && attempt(() => storage().getItem(key), null) === null;
      if (isRemoved && !isSame(parsed(change.oldValue), current)) keep(current);
    },
    drop: (): void => {
      current = empty;
      dropMine();
      mine = null;
      onKept(true);
    },
  };
}

export const hasDraft = (team: string, storage: () => Storage): boolean => attempt(() => Object.keys(storage()).some((key) => key.startsWith(`${prefix}${team}.`)), false);

export function dropOldDrafts(owners: LiveOwners | null, storage: () => Storage, nowMilliseconds: number): void {
  const own = owners && `${prefix}${owners.team}.`;
  const live = new Set(owners && [...owners.bots.map((id) => keyOf({ team: owners.team, kind: "bot", id })), ...(owners.rooms ?? []).map((id) => keyOf({ team: owners.team, kind: "room", id }))]);
  const isOld = (key: string, raw: string | null): boolean => {
    // The page doesn't know which threads exist, so their drafts leave by their age.
    if (own === null || !key.startsWith(own) || key.startsWith(`${own}thread.`)) return nowMilliseconds - (parsed(raw)?.changedAtMilliseconds ?? 0) > othersKeptForMilliseconds;
    return !live.has(key) && (owners?.rooms !== null || !key.startsWith(`${own}room.`));
  };
  attempt(() => {
    const kept = storage();
    Array.from({ length: kept.length }, (_, index) => kept.key(index) ?? "")
      .filter((key) => key.startsWith(oldRoomPrefix) || (key.startsWith(prefix) && isOld(key, kept.getItem(key))))
      .forEach((key) => kept.removeItem(key));
  }, undefined);
}
