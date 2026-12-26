import { closeAtOnce } from "../team/close-at-once.ts";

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

// The same for Back, which can't wait. False when the page has to stay: another dialog waits for the user, or the card would lose a text.
export function uncoverPage(): boolean {
  const [dialog, ...others] = document.querySelectorAll<HTMLDialogElement>("dialog[open]");
  if (!dialog) return true;
  if (others.length || dialog.dataset["card"] === undefined || dialog.dataset["loses"] === "true") return false;
  closeAtOnce(dialog);
  return true;
}

// A card is drawn again when the user comes back to it, so its link is found by its text and by how many equal ones are before it.
const linksIn = (dialog: Element, text: string): readonly HTMLElement[] => [...dialog.querySelectorAll<HTMLElement>(".mention, button")].filter(({ textContent }) => textContent.trim() === text);

export function placeOfLink(dialog: Element | null, link: Element | null): { readonly text: string; readonly at: number } | null {
  const text = link?.textContent.trim() ?? "";
  const at = dialog && text ? linksIn(dialog, text).findIndex((one) => one === link) : -1;
  return at < 0 ? null : { text, at };
}

export const linkAt = (dialog: Element | null, place: ReturnType<typeof placeOfLink>): HTMLElement | null => (dialog && place ? (linksIn(dialog, place.text)[place.at] ?? null) : null);
