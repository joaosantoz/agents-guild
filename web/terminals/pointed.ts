import type { Terminal } from "@xterm/xterm";
import type { Anchor } from "../files/provided.ts";
import { isHeld, isHeldKey } from "../files/useOutside.ts";
import { type NamedCells, namedInTerminal, type Row, type Stretch } from "./named-cell.ts";

type Place = { readonly x: number; readonly y: number };
type Options = {
  readonly terminal: Terminal;
  readonly element: HTMLElement;
  // Says if what the text names gets the line. A click on another path still says why it doesn't open.
  readonly isMarked: (found: NamedCells) => boolean;
  readonly mark: (rectangles: readonly DOMRect[]) => void;
  readonly open: (found: NamedCells, anchor: Anchor) => void;
  // What was opened isn't there anymore, or the user began to type.
  readonly leave: () => void;
};

type Shown = { readonly stretches: readonly Stretch[]; readonly text: string; readonly top: number };

const mostMovedInClick = 4;

function rowOf(terminal: Terminal, number: number): Row | null {
  const line = terminal.buffer.active.getLine(number);
  if (!line) return null;
  const at: number[] = [];
  let text = "";
  for (let column = 0; column < terminal.cols; column += 1) {
    const cell = line.getCell(column);
    // The second cell of a wide letter.
    if (!cell || cell.getWidth() === 0) continue;
    const letters = cell.getChars() || " ";
    text += letters;
    for (let index = 0; index < letters.length; index += 1) at.push(column);
  }
  return { text, at, isWrapped: line.isWrapped };
}

function stop(event: Event): void {
  event.preventDefault();
  event.stopPropagation();
}

// Command, or Ctrl outside of a Mac, and a click open what a terminal names. The lines are read only then, and never while the text arrives.
export function followPointer({ terminal, element, isMarked, mark, open, leave }: Options): () => void {
  let pointer: Place | null = null;
  let pressedAt: Place | null = null;
  let drawn: Shown | null = null;
  let opened: Shown | null = null;
  let changes: readonly { readonly dispose: () => void }[] = [];

  const screen = () => element.querySelector(".xterm-screen")?.getBoundingClientRect() ?? element.getBoundingClientRect();

  function find({ x, y }: Place): NamedCells | null {
    const { left, top, width, height } = screen();
    const column = Math.floor(((x - left) / width) * terminal.cols);
    const row = Math.floor(((y - top) / height) * terminal.rows);
    if (column < 0 || column >= terminal.cols || row < 0 || row >= terminal.rows) return null;
    return namedInTerminal({ rowAt: (number) => rowOf(terminal, number), columns: terminal.cols }, { row: row + terminal.buffer.active.viewportY, column });
  }

  function rectanglesOf(stretches: readonly Stretch[]): readonly DOMRect[] {
    const { left, top, width, height } = screen();
    const [wide, high] = [width / terminal.cols, height / terminal.rows];
    return stretches
      .map(({ row, from, to }) => ({ row: row - terminal.buffer.active.viewportY, from, to }))
      .filter(({ row }) => row >= 0 && row < terminal.rows)
      .map(({ row, from, to }) => new DOMRect(left + from * wide, top + row * high, (to - from) * wide, high));
  }

  const textIn = (stretches: readonly Stretch[]): string => stretches.map(({ row, from, to }) => terminal.buffer.active.getLine(row)?.translateToString(false, from, to) ?? "").join("\n");
  const shownNow = ({ stretches }: NamedCells): Shown => ({ stretches, text: textIn(stretches), top: terminal.buffer.active.viewportY });
  const isThere = ({ stretches, text, top }: Shown): boolean => top === terminal.buffer.active.viewportY && text === textIn(stretches);

  function rest(): void {
    if (drawn || opened) return;
    for (const change of changes) change.dispose();
    changes = [];
  }

  function clear(): void {
    if (!drawn) return;
    drawn = null;
    rest();
    element.style.cursor = "";
    mark([]);
  }

  // Only while there is a line or a box, so a terminal that writes has nothing more to do.
  function watch(): void {
    if (changes.length) return;
    changes = [terminal.onWriteParsed(look), terminal.onScroll(look), terminal.onResize(() => (clear(), giveUp())), terminal.onKey(giveUp)];
  }

  function draw(): void {
    const found = pointer && find(pointer);
    if (!found || !isMarked(found)) return clear();
    drawn = shownNow(found);
    watch();
    element.style.cursor = "pointer";
    mark(rectanglesOf(found.stretches));
  }

  function move(event: MouseEvent): void {
    pointer = { x: event.clientX, y: event.clientY };
    if (isHeld(event) && event.buttons === 0) draw();
    else clear();
  }

  function goOut(): void {
    pointer = null;
    clear();
  }

  function giveUp(): void {
    if (!opened) return;
    opened = null;
    rest();
    leave();
  }

  // Reads only the cells of what is on the screen.
  function look(): void {
    if (drawn && !isThere(drawn)) clear();
    if (opened && !isThere(opened)) giveUp();
  }

  // The program of the terminal can take the mouse, and this click isn't for it.
  function press(event: MouseEvent): void {
    pressedAt = null;
    if (event.button !== 0 || !isHeld(event)) return;
    pressedAt = { x: event.clientX, y: event.clientY };
    stop(event);
  }

  function anchorOf({ stretches }: NamedCells): Anchor {
    return {
      getClientRects: () => rectanglesOf(stretches),
      contains: () => false,
      get isConnected() {
        return element.isConnected;
      },
      closest: (selector) => element.closest<HTMLElement>(selector),
      focus: () => terminal.focus(),
    };
  }

  function click(event: MouseEvent): void {
    if (!pressedAt) return;
    const isDrag = Math.hypot(event.clientX - pressedAt.x, event.clientY - pressedAt.y) > mostMovedInClick;
    pressedAt = null;
    stop(event);
    if (event.detail > 1 || isDrag) return;
    const found = find({ x: event.clientX, y: event.clientY });
    if (!found) return;
    opened = shownNow(found);
    watch();
    open(found, anchorOf(found));
  }

  const release = (event: MouseEvent) => pressedAt && stop(event);
  const down = (event: KeyboardEvent) => pointer && isHeldKey(event.key) && draw();
  const up = (event: KeyboardEvent) => !isHeld(event) && clear();
  const capture = { capture: true };
  element.addEventListener("mousemove", move, capture);
  element.addEventListener("mouseleave", goOut);
  element.addEventListener("mousedown", press, capture);
  element.addEventListener("mouseup", release, capture);
  element.addEventListener("click", click, capture);
  document.addEventListener("keydown", down, capture);
  document.addEventListener("keyup", up, capture);
  window.addEventListener("blur", clear);
  return () => {
    element.removeEventListener("mousemove", move, capture);
    element.removeEventListener("mouseleave", goOut);
    element.removeEventListener("mousedown", press, capture);
    element.removeEventListener("mouseup", release, capture);
    element.removeEventListener("click", click, capture);
    document.removeEventListener("keydown", down, capture);
    document.removeEventListener("keyup", up, capture);
    window.removeEventListener("blur", clear);
    for (const change of changes) change.dispose();
  };
}
