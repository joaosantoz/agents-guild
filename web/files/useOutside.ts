import { onUnmounted } from "vue";
import type { FilePath } from "../formatted/path.ts";
import { isApple } from "../search/shortcut.ts";
import type { Anchor, Files } from "./provided.ts";
import { opensOutside } from "./texts.ts";
import { type Named, namedAt } from "./under-pointer.ts";

type Place = { readonly x: number; readonly y: number };
type Under = { readonly named: Named; readonly element: HTMLElement; readonly range: Range | null };

const onApple = isApple(navigator);
const highlight = "opens-outside";
const mostMovedInClick = 4;

export const isHeldKey = (key: string): boolean => key === (onApple ? "Meta" : "Control");
export const isHeld = ({ metaKey, ctrlKey }: { readonly metaKey: boolean; readonly ctrlKey: boolean }): boolean => (onApple ? metaKey : ctrlKey);

// Safari has the older one of the two.
function letterAt({ x, y }: Place): { readonly node: Text; readonly offset: number } | null {
  const position = document.caretPositionFromPoint?.(x, y);
  const range = position ? null : document.caretRangeFromPoint?.(x, y);
  const [node, offset] = position ? [position.offsetNode, position.offset] : [range?.startContainer, range?.startOffset ?? 0];
  return node instanceof Text ? { node, offset } : null;
}

function textsIn(root: Node): readonly Text[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  while (walker.nextNode()) if (walker.currentNode instanceof Text) texts.push(walker.currentNode);
  return texts;
}

function rangeOf(texts: readonly Text[], start: number, end: number): Range {
  const range = document.createRange();
  let before = 0;
  for (const text of texts) {
    const after = before + text.length;
    if (start >= before && start < after) range.setStart(text, start - before);
    if (end > before && end <= after) range.setEnd(text, end - before);
    before = after;
  }
  return range;
}

const isOver = (range: Range, { x, y }: Place): boolean => [...range.getClientRects()].some(({ left, right, top, bottom }) => x >= left && x <= right && y >= top && y <= bottom);

// Blocks of a formatted text, and a line of an opened file.
const pieces = ".fileLine code, pre, p, li, td, th, h3, h4, h5, h6, .text";

function writtenAt(target: Element, place: Place): Under | null {
  const letter = letterAt(place);
  const parent = letter?.node.parentElement;
  if (!letter || !parent || !target.contains(letter.node)) return null;
  const code = parent.closest<HTMLElement>("code");
  const isCode = code !== null && !code.closest("pre, .fileLine");
  const element = isCode ? code : parent.closest<HTMLElement>(pieces);
  if (!element) return null;
  const texts = textsIn(element);
  const at = texts.slice(0, texts.indexOf(letter.node)).reduce((sum, { length }) => sum + length, 0) + letter.offset;
  const text = texts.map(({ data }) => data).join("");
  // The browser gives the place between two letters, so the pointer can be over the one before it.
  for (const one of [at, at - 1]) {
    const found = one >= 0 ? namedAt(text, one, isCode) : null;
    const range = found && rangeOf(texts, found.start, found.end);
    // A mark in the place of a hidden character isn't in the name of the file.
    const hasMark = range && [...element.querySelectorAll(".hiddenMark")].some((mark) => range.intersectsNode(mark));
    if (found && range && !hasMark && isOver(range, place)) return { named: found, element, range };
  }
  return null;
}

const pathOfButton = (element: HTMLElement): FilePath => ({ path: element.dataset.path ?? "", line: Number(element.dataset.line ?? 0) || null });

// The bot whose folder is where the paths of a text begin. It is empty for a text that belongs to no bot, where only a web address opens.
const botOf = (element: Element): string | undefined => element.closest<HTMLElement>("[data-files-of]")?.dataset.filesOf;

function underPointer(target: EventTarget | null, place: Place): Under | null {
  if (!(target instanceof Element) || botOf(target) === undefined) return null;
  const button = target.closest<HTMLElement>(".path[data-path]");
  if (button) return { named: { kind: "path", file: pathOfButton(button) }, element: button, range: null };
  const link = target.closest<HTMLAnchorElement>("a[href]");
  if (link) return { named: { kind: "address", href: link.href }, element: link, range: null };
  if (target.closest("button, input, textarea, select, [role='button']")) return null;
  const under = writtenAt(target, place);
  return under?.named.kind === "path" && !botOf(target) ? null : under;
}

// The text has no element of its own, so the box of a refusal stands by its range.
function anchorOf({ element, range }: Under): Anchor {
  if (!range) return element;
  const before = document.activeElement;
  return {
    getClientRects: () => range.getClientRects(),
    contains: () => false,
    get isConnected() {
      return element.isConnected;
    },
    closest: (selector: string) => element.closest<HTMLElement>(selector),
    focus: (options) => before instanceof HTMLElement && before.focus(options),
  };
}

// Command, or Ctrl outside of a Mac, and a click open what is under the pointer outside of the app. One listener serves the whole page, so a long conversation has none for each path.
export function useOutside(files: Files, nameOf: (bot: number) => string): void {
  let pointer: Place = { x: 0, y: 0 };
  let pressedAt: Place = pointer;
  let marked: HTMLElement | null = null;
  let isKeyDown = false;

  function clear(): void {
    isKeyDown = false;
    if (!marked) return;
    delete marked.dataset.outside;
    marked = null;
    CSS.highlights?.delete(highlight);
  }

  function mark(target: EventTarget | null): void {
    const under = underPointer(target, pointer);
    clear();
    isKeyDown = true;
    if (!under || (under.named.kind === "path" && !opensOutside(under.named.file.path))) return;
    marked = under.element;
    marked.dataset.outside = under.range ? "text" : "whole";
    if (under.range && "highlights" in CSS) CSS.highlights.set(highlight, new Highlight(under.range));
  }

  function openFile(file: FilePath, element: HTMLElement, anchor: Anchor): void {
    const bot = Number(botOf(element));
    void files.openOutside({ bot: { id: bot, name: nameOf(bot) }, file, anchor, among: [] });
  }

  function move(event: PointerEvent): void {
    pointer = { x: event.clientX, y: event.clientY };
    if (isHeld(event)) mark(event.target);
    else clear();
  }

  // The text moves below a pointer that is still.
  function scroll(): void {
    if (isKeyDown) mark(document.elementFromPoint(pointer.x, pointer.y));
  }

  function press(event: KeyboardEvent): void {
    if (isHeldKey(event.key)) return mark(document.elementFromPoint(pointer.x, pointer.y));
    const { activeElement } = document;
    if (event.key !== "Enter" || !isHeld(event) || !(activeElement instanceof HTMLElement) || !activeElement.matches("[data-files-of] .path[data-path]")) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) openFile(pathOfButton(activeElement), activeElement, activeElement);
  }

  function click(event: MouseEvent): void {
    if (event.button !== 0 || !isHeld(event)) return;
    const place = { x: event.clientX, y: event.clientY };
    const under = underPointer(event.target, place);
    // The browser opens a link in another tab by itself.
    if (!under || (under.named.kind === "address" && !under.range)) return;
    event.preventDefault();
    event.stopPropagation();
    const isDrag = Math.hypot(place.x - pressedAt.x, place.y - pressedAt.y) > mostMovedInClick;
    if (event.detail > 1 || isDrag) return;
    if (under.named.kind === "path") return openFile(under.named.file, under.element, anchorOf(under));
    window.open(under.named.href, "_blank", "noopener,noreferrer");
  }

  const down = (event: PointerEvent) => void (pressedAt = { x: event.clientX, y: event.clientY });
  const release = (event: KeyboardEvent) => !isHeld(event) && clear();
  const capture = { capture: true, passive: true };

  document.addEventListener("pointermove", move, capture);
  // The browser also sends this one when the page moves below a pointer that is still.
  document.addEventListener("pointerover", move, capture);
  document.addEventListener("pointerdown", down, capture);
  document.addEventListener("scroll", scroll, capture);
  document.addEventListener("click", click, { capture: true });
  document.addEventListener("keydown", press, { capture: true });
  document.addEventListener("keyup", release, { capture: true });
  // Command and Tab goes to another window, and the page never hears that the key was let go.
  window.addEventListener("blur", clear);
  onUnmounted(() => {
    clear();
    document.removeEventListener("pointermove", move, capture);
    document.removeEventListener("pointerover", move, capture);
    document.removeEventListener("pointerdown", down, capture);
    document.removeEventListener("scroll", scroll, capture);
    document.removeEventListener("click", click, { capture: true });
    document.removeEventListener("keydown", press, { capture: true });
    document.removeEventListener("keyup", release, { capture: true });
    window.removeEventListener("blur", clear);
  });
}
