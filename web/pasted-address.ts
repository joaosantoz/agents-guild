import { tokenIn } from "./token.ts";

export type PasteProblem = "empty" | "notAddress" | "otherPage" | "noToken" | "refused" | "noAnswer";
export type Pasted = { readonly token: string } | { readonly problem: PasteProblem };

const onlyToken = /^[A-Za-z0-9_-]{32,}$/;
// The terminal writes a word before the address, and the whole line can be copied.
const firstAddress = /https?:\/\/\S+/i;

function addressIn(text: string): URL | null {
  const [found] = firstAddress.exec(text) ?? [];
  return found !== undefined && URL.canParse(found) ? new URL(found) : null;
}

// Only the token leaves here. The page never goes to an address that was pasted.
export function readPasted(text: string, origin: string): Pasted {
  const written = text.trim();
  if (written === "") return { problem: "empty" };
  if (onlyToken.test(written)) return { token: written };
  const address = addressIn(written);
  if (!address) return { problem: "notAddress" };
  if (address.origin !== origin) return { problem: "otherPage" };
  const token = tokenIn(address.hash);
  return token === null ? { problem: "noToken" } : { token };
}

export async function tryPasted(text: string, origin: string, statusOf: (token: string) => Promise<number>): Promise<Pasted> {
  const pasted = readPasted(text, origin);
  if ("problem" in pasted) return pasted;
  const status = await statusOf(pasted.token).catch(() => null);
  if (status === 401) return { problem: "refused" };
  return status !== null && status >= 200 && status < 300 ? pasted : { problem: "noAnswer" };
}

export function problemText(problem: PasteProblem, origin: string): string {
  const texts: Readonly<Record<PasteProblem, string>> = {
    empty: "Paste the address first.",
    notAddress: "This isn't an address of agents-guild.",
    otherPage: `This is the address of another page. The right one begins with ${origin}/`,
    noToken: "This address has no token at its end. Copy the whole line.",
    refused: "This address is from before the last restart, or is wrong. Copy the last one that the terminal shows.",
    noAnswer: "The server isn't answering. Start it, and paste the address that it shows.",
  };
  return texts[problem];
}
