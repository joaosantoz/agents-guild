import { isTokenAddress } from "../token.ts";

// A covered step is the one of a card or of a form over a place, with the same address. Back leaves it, and the place stays.
type Step = { readonly at: number; readonly hash: string; readonly isCovered: boolean };
type Shown = Pick<Step, "hash" | "isCovered">;

type Write = (state: unknown, unused: string, url: string) => void;

type Parts = {
  readonly history: { readonly state: unknown; readonly pushState: Write; readonly replaceState: Write; readonly go: (steps: number) => void };
  readonly place: { readonly hash: string; readonly pathname: string };
  readonly storage: Pick<Storage, "getItem" | "setItem">;
  // Opens the place of an address, or what the page has when it isn't there anymore.
  readonly open: (hash: string) => void;
  readonly shown: () => Shown;
  // Closes the card that is open. False when the page has to stay where it is.
  readonly uncover: () => boolean;
};

const storageKey = "agents-guild.step";

function stepIn(state: unknown, hash: string): Step | null {
  if (typeof state !== "object" || state === null || !("at" in state) || !("isCovered" in state)) return null;
  return typeof state.at === "number" && Number.isInteger(state.at) ? { at: state.at, hash, isCovered: state.isCovered === true } : null;
}

export function createSteps({ history, place, storage, open, shown, uncover }: Parts) {
  let here: Step | null = null;
  // The browser goes to another step a little after the page asks. Until then, nothing is written.
  let isGoing = false;
  let isByServer = false;

  function write(how: "pushState" | "replaceState", step: Step): void {
    here = step;
    history[how]({ at: step.at, isCovered: step.isCovered }, "", `${place.pathname}${step.hash}`);
    storage.setItem(storageKey, String(step.at));
  }

  // Zero would load the page again.
  function go(steps: number): void {
    if (steps === 0) return;
    isGoing = true;
    history.go(steps);
  }

  function follow(): void {
    if (!here || isGoing) return;
    const { hash, isCovered } = shown();
    const isSame = hash === here.hash;
    if (isSame && here.isCovered && !isCovered) return go(-1);
    if (!isSame) write(isByServer || here.isCovered ? "replaceState" : "pushState", { at: here.at + (isByServer || here.isCovered ? 0 : 1), hash, isCovered: here.isCovered && isCovered });
    isByServer = false;
    if (isCovered && !here.isCovered) write("pushState", { at: here.at + 1, hash, isCovered: true });
  }

  return {
    // The first place never makes a step, so Back doesn't stop at an address without a place.
    begin(): void {
      if (here) return;
      here = stepIn(history.state, place.hash) ?? { at: Number(storage.getItem(storageKey) ?? -1) + 1, hash: place.hash, isCovered: false };
      const { hash } = shown();
      if (!here.isCovered || hash !== here.hash) write("replaceState", { at: here.at, hash, isCovered: false });
      follow();
    },

    follow,

    // What changes only because of a new state of the server takes the place of the step.
    followServer(): void {
      isByServer = true;
    },

    // The user went back or forward, or wrote another address.
    arrive(state: unknown): void {
      if (!here || isTokenAddress(place.hash)) return;
      const next = stepIn(state, place.hash) ?? { at: here.at + 1, hash: place.hash, isCovered: false };
      if (isGoing) {
        isGoing = false;
        here = next;
        return follow();
      }
      if (!uncover()) return go(here.at - next.at);
      here = next;
      open(next.hash);
      // Nothing is over the place after a reload or a return, so the covered step is left.
      if (next.isCovered) return shown().hash === next.hash ? go(-1) : write("replaceState", { ...next, hash: shown().hash, isCovered: false });
      write("replaceState", { ...next, hash: shown().hash });
    },
  };
}
