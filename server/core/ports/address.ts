export type Address = {
  readonly machine: string | null;
  readonly terminal: string;
};

const pattern = /^(?:(?<machine>[A-Za-z0-9][A-Za-z0-9._-]*)\/)?(?<terminal>t[0-9][0-9a-z]*)$/;

export function parseAddress(text: string): Address | null {
  const { machine = null, terminal } = pattern.exec(text)?.groups ?? {};
  return terminal === undefined ? null : { machine, terminal };
}

export function formatAddress({ machine, terminal }: Address): string {
  return machine === null ? terminal : `${machine}/${terminal}`;
}
