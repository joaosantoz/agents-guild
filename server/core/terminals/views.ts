import { parseAddress } from "../ports/address.ts";
import type { AttachOptions, Attachment, Session, Terminals, TerminalSize } from "../ports/terminals.ts";

export type { Attachment, TerminalSize };

const historyLines = 1000;

export type Attach = (size: TerminalSize, onOutput: AttachOptions["onOutput"]) => Attachment;

export type View = () => Promise<Attach | null>;

export function viewsOf({ read, attach }: Pick<Terminals, "read" | "attach">, onKeys: (session: Session, keys: string) => void): (address: string, createdAt: string) => View | null {
  return (address, createdAt) => {
    const parsed = parseAddress(address);
    const createdAtMilliseconds = Number(createdAt);
    if (parsed === null || !Number.isSafeInteger(createdAtMilliseconds)) return null;
    return async () => {
      const terminal = await read(parsed);
      if (!terminal?.isLive || terminal.session.createdAtMilliseconds !== createdAtMilliseconds) return null;
      return (size, onOutput) => {
        const attachment = attach(parsed, { size, historyLines, onOutput });
        const write = (keys: string) => {
          onKeys(terminal.session, keys);
          attachment.write(keys);
        };
        return { ...attachment, write };
      };
    };
  };
}
