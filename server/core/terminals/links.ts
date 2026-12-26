import type { Address } from "../ports/address.ts";
import { freshLinkMilliseconds, type Terminals } from "../ports/terminals.ts";

const checkEvery = 1000;
const typingLasts = 10_000;

export type LinksOptions = {
  readonly terminals: Pick<Terminals, "answers">;
  readonly now: () => number;
  readonly after: (milliseconds: number, run: () => void) => () => void;
  readonly onError: (error: unknown) => void;
};

export type Links = {
  readonly type: (address: Address, send: () => void, lose: () => void) => void;
  readonly answers: (address: Address) => Promise<boolean>;
  readonly stop: () => void;
};

type Held = { readonly since: number; readonly send: () => void; readonly lose: () => void };

type Link = {
  address: Address;
  askedAt: number;
  typedAt: number;
  asking: Promise<boolean> | null;
  held: Held[];
  cancel: (() => void) | null;
};

export function createLinks({ terminals, now, after, onError }: LinksOptions): Links {
  const links = new Map<string, Link>();
  let isStopped = false;

  const linkOf = (address: Address, machine: string): Link => {
    const link = links.get(machine) ?? { address, askedAt: -Infinity, typedAt: -Infinity, asking: null, held: [], cancel: null };
    link.address = address;
    links.set(machine, link);
    return link;
  };

  const release = (link: Link, isAnswered: boolean) => {
    const held = link.held.splice(0);
    const isInTime = isAnswered && now() - (held[0]?.since ?? 0) <= freshLinkMilliseconds;
    let areLost = !isInTime;
    held.forEach(({ send, lose }) => {
      if (areLost) return lose();
      try {
        send();
      } catch (error) {
        // A later key without this one could mean something else.
        areLost = true;
        onError(error);
        lose();
      }
    });
  };

  const ask = (link: Link): Promise<boolean> => {
    if (link.asking) return link.asking;
    const askedAt = now();
    link.asking = terminals.answers(link.address, freshLinkMilliseconds).catch(() => false).then((isAnswered) => {
      link.asking = null;
      if (isAnswered) link.askedAt = askedAt;
      release(link, isAnswered);
      return isAnswered;
    });
    return link.asking;
  };

  const keepAsking = (link: Link) => {
    if (link.cancel || isStopped) return;
    link.cancel = after(checkEvery, () => {
      link.cancel = null;
      if (now() - link.typedAt >= typingLasts) return;
      void ask(link);
      keepAsking(link);
    });
  };

  return {
    type: (address, send, lose) => {
      if (address.machine === null) return send();
      const link = linkOf(address, address.machine);
      link.typedAt = now();
      keepAsking(link);
      const age = now() - link.askedAt;
      if (link.held.length === 0 && age < freshLinkMilliseconds) {
        if (age >= checkEvery) void ask(link);
        return send();
      }
      link.held.push({ since: now(), send, lose });
      void ask(link);
    },
    answers: (address) => (address.machine === null ? Promise.resolve(true) : ask(linkOf(address, address.machine))),
    stop: () => {
      isStopped = true;
      links.forEach(({ cancel }) => cancel?.());
    },
  };
}
