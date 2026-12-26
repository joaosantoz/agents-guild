import type { ErrorAnswer } from "../contract/requests.ts";

// The server refuses the page after it starts again, because each start has another token.
export const refusedTitle = "Paste the address · agents-guild";

export const refusedNotice = { title: "The address of agents-guild changed", body: "This page stopped. Paste the new address, which the server shows in its terminal.", tag: "agents-guild.restarted" };

type Refusal = { readonly hadState: boolean; readonly hadToken: boolean; readonly hasText: boolean };

// A page that never had a state was opened without the token, as an installed app is, or with a wrong one.
export function pasteTitle({ hadState, hadToken }: Pick<Refusal, "hadState" | "hadToken">): string {
  if (hadState) return "The address changed. Paste the new one";
  return hadToken ? "This address is wrong or old. Paste the new one" : "Paste the address of agents-guild";
}

export function pasteText({ hadState, hasText }: Pick<Refusal, "hadState" | "hasText">, origin: string): readonly string[] {
  const where = `The server shows it in its terminal. It begins with ${origin}/`;
  return hadState ? [where, `${hasText ? "What you were writing comes back. " : ""}The page shows the last known state.`] : [where];
}

const pasteFirst = "Paste the new address first.";

// The server names the address that it showed. The page has the field for it, so what the user tried to do says to use it.
export async function withPasteFirst(response: Response): Promise<Response> {
  if (response.status !== 401) return response;
  const { error } = (await response.json()) as ErrorAnswer;
  return Response.json({ error: { ...error, message: pasteFirst } }, { status: 401 });
}

// A part that only reads doesn't repeat what the field says.
export const unlessRefused = (problem: string | null | undefined): string => (problem === pasteFirst ? "" : (problem ?? ""));

// Who looks at the page reads it there.
export const isToldOutside = ({ isHidden, hadState, isAllowed }: { readonly isHidden: boolean; readonly hadState: boolean; readonly isAllowed: boolean }): boolean => isHidden && hadState && isAllowed;
