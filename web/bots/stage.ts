import { computed, ref, watch } from "vue";
import { saveTheme, storedTheme, type ThemeChoice, themeKey, themeOf } from "../settings/theme.ts";
import { createMotions } from "./motion.ts";

const dark = window.matchMedia("(prefers-color-scheme: dark)");
const lessMovement = window.matchMedia("(prefers-reduced-motion: reduce)");
const isInTerminal = (): boolean => Boolean(document.activeElement?.closest(".screen"));
const isFrozenNow = (): boolean => document.visibilityState === "hidden" || isInTerminal();

const isSystemDark = ref(dark.matches);
export const themeChoice = ref(storedTheme(localStorage));
export const theme = computed(() => themeOf(themeChoice.value, isSystemDark.value));
// The style has the colors of the theme that the root says.
watch(theme, (next) => (document.documentElement.dataset["theme"] = next), { immediate: true, flush: "sync" });

export function changeTheme(choice: ThemeChoice): void {
  themeChoice.value = choice;
  saveTheme(choice, localStorage);
}
// Every tab of this browser has the same one.
addEventListener("storage", ({ key }) => (key === themeKey || key === null) && (themeChoice.value = storedTheme(localStorage)));

// Nothing moves on a hidden page, or while the cursor is in a terminal. With less movement, things may still fade.
export const isPageFrozen = ref(isFrozenNow());
export const hasLessMovement = ref(lessMovement.matches);
export const isPageStill = computed(() => isPageFrozen.value || hasLessMovement.value);

const look = () => (isPageFrozen.value = isFrozenNow());
dark.addEventListener("change", () => (isSystemDark.value = dark.matches));
lessMovement.addEventListener("change", () => (hasLessMovement.value = lessMovement.matches));
document.addEventListener("visibilitychange", look);
document.addEventListener("focusin", look);
// The next element has the focus only after this event.
document.addEventListener("focusout", () => queueMicrotask(look));

export const follow = createMotions({
  after: (milliseconds, work) => {
    const timer = setTimeout(work, milliseconds);
    return () => clearTimeout(timer);
  },
  now: () => Number(document.timeline.currentTime ?? 0),
});

const seen = new WeakMap<Element, (isSeen: boolean) => void>();
const observer = new IntersectionObserver((entries) => {
  for (const { target, isIntersecting } of entries) seen.get(target)?.(isIntersecting);
});

export function watchSeen(element: Element, tell: (isSeen: boolean) => void): () => void {
  seen.set(element, tell);
  observer.observe(element);
  return () => {
    observer.unobserve(element);
    seen.delete(element);
  };
}
