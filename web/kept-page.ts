import { createKeptTexts } from "./kept-texts.ts";

export const keptTexts = createKeptTexts({
  storage: () => localStorage,
  now: Date.now,
  tab: crypto.randomUUID(),
  after: (milliseconds, run) => {
    const timer = setTimeout(run, milliseconds);
    return () => clearTimeout(timer);
  },
});

addEventListener("pagehide", keptTexts.flush);
addEventListener("storage", ({ storageArea, key, newValue }) => storageArea === localStorage && keptTexts.follow(key, newValue));
document.addEventListener("visibilitychange", () => document.visibilityState === "hidden" && keptTexts.flush());
