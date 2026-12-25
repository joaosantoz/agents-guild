type Focused = { readonly matches: (selector: string) => boolean; readonly closest: (selector: string) => unknown; readonly value?: unknown };

// The last choice of the user wins: an answer that arrives after another one opens nothing.
export function createLastChoice() {
  let choices = 0;

  function hold(): () => boolean {
    const current = choices;
    return () => current === choices;
  }

  return {
    choose: (): void => {
      choices += 1;
    },
    hold,
    wait: async <Answer>(answer: Promise<Answer>): Promise<Answer | null> => {
      const isLast = hold();
      const arrived = await answer;
      return isLast() ? arrived : null;
    },
  };
}

export const lastChoice = createLastChoice();

const textFields = "textarea, input:not([type=checkbox], [type=radio])";

// The field of a terminal is always empty, so there the place says it.
export function isWriting(element: Focused | null): boolean {
  if (!element?.matches(textFields)) return false;
  return element.closest(".screen") !== null || element.value !== "";
}
