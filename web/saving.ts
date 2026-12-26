export const lostText = "The server didn't answer. It is safe to try again.";

const quietFor = 1000;
export const longestSaving = 10_000;

// "asked" says nothing yet, because most saves end before anybody could read it. With "lost" the field is free, and the first answer still counts if it comes.
export type SavingStep = "none" | "asked" | "saving" | "lost";
export type After = (milliseconds: number, work: () => void) => () => void;

export const isBeingSaved = (step: SavingStep): boolean => step === "asked" || step === "saving";

export function afterTime(milliseconds: number, work: () => void): () => void {
  const timer = setTimeout(work, milliseconds);
  return () => clearTimeout(timer);
}

export type Saving = ReturnType<typeof createSaving>;

export function createSaving(onStep: (step: SavingStep) => void, after: After = afterTime) {
  let step: SavingStep = "none";
  let newest = 0;
  let stops: readonly (() => void)[] = [];

  function show(next: SavingStep): void {
    step = next;
    onStep(next);
  }

  function end(next: "none" | "lost" = "none"): void {
    for (const stop of stops) stop();
    stops = [];
    show(next);
  }

  return {
    begin: (): number => {
      const isAgain = step === "lost";
      end();
      newest += 1;
      show(isAgain ? "saving" : "asked");
      stops = [...(isAgain ? [] : [after(quietFor, () => show("saving"))]), after(longestSaving, () => show("lost"))];
      return newest;
    },
    isNewest: (attempt: number): boolean => attempt === newest,
    isLost: (): boolean => step === "lost",
    end,
  };
}
