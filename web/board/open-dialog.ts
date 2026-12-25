export function focusWork(isToConfirm: boolean): void {
  const confirmation = isToConfirm ? document.querySelector<HTMLElement>(".work .confirmDone") : null;
  (document.getElementById("work-answer") ?? confirmation ?? document.getElementById("work-title"))?.focus();
}

export type CardInDialog = { readonly project: number; readonly number: number };

export const isOpenCard = ({ project, number }: CardInDialog): boolean => document.querySelector(`dialog[open][data-card="${project} ${number}"]`) !== null;

// It closes as with Esc, which keeps what was written for the next time that the card opens. A card that was removed never opens again, so one with a text stays.
export async function closeOpenCard(): Promise<boolean> {
  const [dialog, ...others] = document.querySelectorAll<HTMLDialogElement>("dialog[open]");
  if (!dialog) return true;
  if (others.length || dialog.dataset["card"] === undefined || dialog.dataset["loses"] === "true") return false;
  const closed = new Promise((resolve) => dialog.addEventListener("close", resolve, { once: true }));
  dialog.close();
  await closed;
  return true;
}
