import type { ShownFile } from "../../contract/attached-files.ts";
import type { ShownImage } from "../../contract/images.ts";

type Attachments = { readonly images?: readonly ShownImage[]; readonly files?: readonly ShownFile[] };
export type Piece = { readonly kind: "image"; readonly image: ShownImage; readonly index: number } | { readonly kind: "file"; readonly file: ShownFile };

// The files say their places, and the images take the others in their order.
export function piecesOf({ images = [], files = [] }: Attachments): readonly Piece[] {
  const placed = new Map(files.map((file) => [file.position, file]));
  const left = images.map((image, index): Piece => ({ kind: "image", image, index }));
  const pieces = Array.from({ length: images.length + files.length }, (_, index): Piece | undefined => {
    const file = placed.get(index + 1);
    return file ? { kind: "file", file } : left.shift();
  });
  return pieces.filter((piece) => piece !== undefined);
}
