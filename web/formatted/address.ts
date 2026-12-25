export type Address = { readonly href: string; readonly shown: string };

export const turnsText = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g;

// A character that changes the direction of the text could show an address backwards.
export const withoutTurns = (text: string): string => text.replace(turnsText, "");

// The browser reads the address, and the page shows what it understood, so a name in other letters appears as xn--.
export function addressOf(written: string): Address | null {
  if (!URL.canParse(written)) return null;
  const { href, protocol, username, password } = new URL(written);
  if ((protocol !== "https:" && protocol !== "http:") || username || password) return null;
  return { href, shown: href.replace(/^https:\/\//, "") };
}

export const isSameAddress = (text: string, { href, shown }: Address): boolean => [href, shown].some((address) => address === text || address === `${text}/`);

const longestShown = 60;

// The name of the site is never cut.
export function shortened({ href, shown }: Address): string | null {
  const { protocol, host } = new URL(href);
  const site = protocol === "http:" ? `http://${host}` : host;
  const end = Math.max(longestShown, site.length + 1);
  return shown.length > end ? shown.slice(0, end) : null;
}
