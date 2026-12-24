export const layouts = [1, 2, 4] as const;

export type Layout = (typeof layouts)[number];

export type OpenTerminal = {
  readonly key: string;
  readonly address: string;
  readonly createdAtMilliseconds: number;
  readonly title: string;
};

export function opened(open: readonly OpenTerminal[], next: OpenTerminal, layout: Layout): readonly OpenTerminal[] {
  if (open.some(({ key }) => key === next.key)) return open;
  return [...open, next].slice(-layout);
}

export function layoutFor(layout: Layout, count: number): Layout {
  return layouts.find((choice) => choice >= count && choice >= layout) ?? 4;
}
