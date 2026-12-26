// The server refuses the page after it starts again, because each start has another token.
export const refusedTitle = "Open the new address · agents-guild";
const newAddress = "Open the new address, which the server shows in its terminal.";

export const refusedNotice = { title: "agents-guild restarted", body: `This page stopped. ${newAddress}`, tag: "agents-guild.restarted" };

export const refusedText = (hasText: boolean): string => `The server restarted, so this page stopped. ${newAddress}${hasText ? " What you were writing comes back there." : ""} The page shows the last known state.`;

// Who looks at the page reads it there. A page that never had a state was opened with a wrong address.
export const isToldOutside = ({ isHidden, hadState, isAllowed }: { readonly isHidden: boolean; readonly hadState: boolean; readonly isAllowed: boolean }): boolean => isHidden && hadState && isAllowed;
