const colors = 7;

export const colorOf = (bot: number): string => `var(--bot-${((bot - 1) % colors) + 1})`;
