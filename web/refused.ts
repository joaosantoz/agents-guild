// The server refuses the page after it starts again, because each start has another token.
export const refusedTitle = "Paste the address · agents-guild";

export const refusedNotice = { title: "agents-guild restarted", body: "This page stopped. Paste the new address, which the server shows in its terminal.", tag: "agents-guild.restarted" };

type Refusal = { readonly hadState: boolean; readonly hadToken: boolean; readonly hasText: boolean };

// A page that never had a state was opened without the token, as an installed app is, or with a wrong one.
export function pasteTitle({ hadState, hadToken }: Pick<Refusal, "hadState" | "hadToken">): string {
  if (hadState) return "The server restarted. Paste the new address";
  return hadToken ? "This address is wrong or old. Paste the new one" : "Paste the address of agents-guild";
}

export function pasteText({ hadState, hasText }: Pick<Refusal, "hadState" | "hasText">, origin: string): readonly string[] {
  const where = `The server shows it in its terminal. It begins with ${origin}/`;
  return hadState ? [where, `${hasText ? "What you were writing comes back. " : ""}The page shows the last known state.`] : [where];
}

// Who looks at the page reads it there.
export const isToldOutside = ({ isHidden, hadState, isAllowed }: { readonly isHidden: boolean; readonly hadState: boolean; readonly isAllowed: boolean }): boolean => isHidden && hadState && isAllowed;
