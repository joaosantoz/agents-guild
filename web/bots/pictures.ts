import type { Look } from "./choice.ts";
import { shades, type Theme } from "./colors.ts";
import { drawings } from "./drawings.ts";
import { paint, squaresInFile } from "./paint.ts";

export type Part = "body" | "hat";
export type Painted = Readonly<Record<Part, OffscreenCanvas>>;

const files = import.meta.glob<string>("./drawings/*.webp", { eager: true, query: "?url", import: "default" });
const used = new Map<string, { users: number; readonly painted: Promise<Painted> }>();
let turn: Promise<unknown> = Promise.resolve();

const pause = (): Promise<void> => new Promise((resolve) => setTimeout(resolve));

async function paintPart(look: Look, theme: Theme, part: Part): Promise<OffscreenCanvas> {
  const image = new Image();
  image.src = files[`./drawings/${look.class}-${part}.webp`] ?? "";
  await image.decode();
  const size = image.naturalHeight;
  const drawing = new OffscreenCanvas(size * squaresInFile, size).getContext("2d", { willReadFrequently: true });
  const picture = new OffscreenCanvas(size, size);
  const pen = picture.getContext("2d");
  if (!drawing || !pen) throw new Error("The browser gave no canvas.");
  drawing.drawImage(image, 0, 0);
  const pixels = drawing.getImageData(0, 0, size * squaresInFile, size).data;
  pen.putImageData(new ImageData(paint(pixels, size, shades[look.color][theme], drawings[look.class].fixedColors[part]), size, size), 0, 0);
  return picture;
}

// One part at a time, with a pause between two, so a click or a key never waits for more than one.
function inTurn<Result>(work: () => Promise<Result>): Promise<Result> {
  const mine = turn.then(pause).then(work);
  turn = mine.catch(() => undefined);
  return mine;
}

async function paintAll(look: Look, theme: Theme): Promise<Painted> {
  const [body, hat] = await Promise.all([inTurn(() => paintPart(look, theme, "body")), inTurn(() => paintPart(look, theme, "hat"))]);
  return { body, hat };
}

// Equal bots share one painted picture, which leaves the memory with the last of them. One that failed is tried again by the next bot.
export function takePicture(look: Look, theme: Theme): { readonly painted: Promise<Painted>; readonly leave: () => void } {
  const key = `${look.class} ${look.color} ${theme}`;
  const entry = used.get(key) ?? { users: 0, painted: paintAll(look, theme) };
  used.set(key, entry);
  entry.users += 1;
  const forget = () => used.get(key) === entry && used.delete(key);
  entry.painted.catch(forget);
  return {
    painted: entry.painted,
    leave: () => {
      entry.users -= 1;
      if (!entry.users) forget();
    },
  };
}
