export type WantedCard = { readonly project: number; readonly number: number; readonly comment?: number | null; readonly isToAnswer?: boolean; readonly isLast: () => boolean };
