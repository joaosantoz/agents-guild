import type { BotView } from "../../contract/team.ts";

export const layouts = [1, 2, 4] as const;

export type Layout = (typeof layouts)[number];

export type OpenTerminal = {
  readonly key: string;
  readonly address: string;
  readonly createdAtMilliseconds: number;
  readonly title: string;
  readonly bot: number | null;
};

type Row = Omit<OpenTerminal, "bot">;
type Owner = Pick<BotView, "id" | "name" | "address">;

export type NextTerminal = { readonly bot: string; readonly terminal: OpenTerminal };

// The bot is kept with the panel, because its address changes when the app opens another terminal for it.
export function panelOf({ key, address, createdAtMilliseconds, title }: Row, bots: readonly Owner[]): OpenTerminal {
  return { key, address, createdAtMilliseconds, title, bot: bots.find((bot) => bot.address === address)?.id ?? null };
}

export function nextTerminalOf({ key, bot }: OpenTerminal, bots: readonly Owner[], rows: readonly Row[]): NextTerminal | null {
  const owner = bots.find(({ id }) => id === bot);
  const row = owner && rows.find(({ address }) => address === owner.address);
  return row && row.key !== key ? { bot: owner.name, terminal: panelOf(row, bots) } : null;
}

export function replaced(open: readonly OpenTerminal[], key: string, next: OpenTerminal): readonly OpenTerminal[] {
  if (open.some((terminal) => terminal.key === next.key)) return open.filter((terminal) => terminal.key !== key);
  return open.map((terminal) => (terminal.key === key ? next : terminal));
}

export function opened(open: readonly OpenTerminal[], next: OpenTerminal, layout: Layout): readonly OpenTerminal[] {
  if (open.some(({ key }) => key === next.key)) return open;
  return [...open, next].slice(-layout);
}

export function layoutFor(layout: Layout, count: number): Layout {
  return layouts.find((choice) => choice >= count && choice >= layout) ?? 4;
}
