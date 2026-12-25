// The last choice of the user wins: an answer that arrives after another one, or after the user began to write, opens nothing.
export function createLastChoice() {
  let choices = 0;
  let hasWritten = false;

  function hold(): () => boolean {
    const current = choices;
    return () => current === choices;
  }

  return {
    choose: (): void => {
      choices += 1;
      hasWritten = false;
    },
    write: (): void => {
      choices += 1;
      hasWritten = true;
    },
    // A part of the page that is ready late takes the focus only if the user didn't begin to write after the choice that opened it.
    canTakeFocus: (): boolean => !hasWritten,
    hold,
    wait: async <Answer>(answer: Promise<Answer>): Promise<Answer | null> => {
      const isLast = hold();
      const arrived = await answer;
      return isLast() ? arrived : null;
    },
  };
}

export const lastChoice = createLastChoice();

const writingPlaces = "textarea, input:not([type=checkbox], [type=radio]), .screen";
const modifiers = ["Shift", "Control", "Alt", "Meta", "CapsLock"];

type Act = { readonly type: string; readonly key?: string; readonly repeat?: boolean; readonly target: unknown };
type Place = { readonly closest: (selector: string) => unknown };

const isPlace = (target: unknown): target is Place => typeof target === "object" && target !== null && "closest" in target;

// A key, a text or a press in a field or in a terminal. Tab counts everywhere, because it can lead to a field.
export function beginsToWrite({ type, key = "", repeat = false, target }: Act): boolean {
  if (type === "keydown" && (repeat || modifiers.includes(key))) return false;
  return (type === "keydown" && key === "Tab") || (isPlace(target) && Boolean(target.closest(writingPlaces)));
}
