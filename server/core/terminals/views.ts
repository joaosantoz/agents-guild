import { isKey, isOnlyMovement } from "../messages/keys.ts";
import { parseAddress } from "../ports/address.ts";
import { freshLinkMilliseconds } from "../ports/terminals.ts";
import type { Links } from "./links.ts";
import type { PageUse } from "./page-use.ts";
import type { SendHolds } from "./send-holds.ts";
import type { AttachOptions, Attachment, Session, Terminals, TerminalSize } from "../ports/terminals.ts";

export { freshLinkMilliseconds, isKey };
export type { TerminalSize };

export type Viewed = Omit<Attachment, "write"> & {
  readonly write: (keys: string, lose: () => void) => void;
};

const historyLines = 1000;

export type Attach = (size: TerminalSize, onOutput: AttachOptions["onOutput"]) => Viewed;

export type View = () => Promise<Attach | null>;

export function viewsOf({ read, attach }: Pick<Terminals, "read" | "attach">, onKeys: (session: Session, keys: string) => void, links: Pick<Links, "type">, use?: Pick<PageUse, "attached" | "typed">, isSending: SendHolds["isSending"] = () => false): (address: string, createdAt: string) => View | null {
  return (address, createdAt) => {
    const parsed = parseAddress(address);
    const createdAtMilliseconds = Number(createdAt);
    if (parsed === null || !Number.isSafeInteger(createdAtMilliseconds)) return null;
    return async () => {
      const terminal = await read(parsed);
      if (!terminal?.isLive || terminal.session.createdAtMilliseconds !== createdAtMilliseconds) return null;
      return (size, onOutput) => {
        const attachment = attach(parsed, { size, historyLines, onOutput });
        const visit = use?.attached(terminal.session);
        void attachment.ended.then(() => visit?.left());
        let isClosed = false;
        const send = (keys: string) => {
          if (isClosed) return;
          if (!isSending(terminal.session) || !isOnlyMovement(keys)) attachment.write(keys);
          use?.typed(terminal.session, keys);
          // It can save the state of the box, and the key doesn't wait for the database.
          onKeys(terminal.session, keys);
        };
        const write = (keys: string, lose: () => void) => (isKey(keys) ? links.type(parsed, () => send(keys), lose) : send(keys));
        const close = () => {
          isClosed = true;
          visit?.left();
          attachment.close();
        };
        const resize = (next: TerminalSize) => {
          visit?.resized();
          attachment.resize(next);
        };
        return { ...attachment, write, resize, close };
      };
    };
  };
}
