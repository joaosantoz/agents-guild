import { type Drawing, drawings } from "./drawings.ts";
import type { Look } from "./choice.ts";
import type { Painted } from "./pictures.ts";

// The colors of the eyes of styles.css, which are the same in the two themes.
const eye = ["#34343a", "#0e0e10", "#000000"] as const;
const shine = "#ffffff";
const inEachSize = new WeakMap<Painted, Map<number, OffscreenCanvas>>();

function drawEyes(pen: OffscreenCanvasRenderingContext2D, { left, right, radius }: Drawing["eyes"]): void {
  const down = (left[1] + right[1]) / 2;
  for (const across of [left[0], right[0]]) {
    pen.save();
    // As the gradient of the drawing, which stretches with the eye.
    pen.translate(across - radius, down - radius * 1.35);
    pen.scale(radius * 2, radius * 2.7);
    const gradient = pen.createRadialGradient(0.4, 0.3, 0, 0.4, 0.3, 0.8);
    eye.forEach((color, index) => gradient.addColorStop([0, 0.6, 1][index] ?? 1, color));
    pen.fillStyle = gradient;
    pen.beginPath();
    pen.arc(0.5, 0.5, 0.5, 0, 2 * Math.PI);
    pen.fill();
    pen.restore();
    pen.save();
    pen.globalAlpha = 0.82;
    pen.fillStyle = shine;
    pen.beginPath();
    pen.ellipse(across - radius * 0.32, down - radius * 0.62, radius * 0.27, radius * 0.34, 0, 0, 2 * Math.PI);
    pen.fill();
    pen.restore();
  }
}

// The body, the open eyes and the hat in one picture, made once for all who show it in that size.
export function stillOf(painted: Painted, look: Look, pixels: number): OffscreenCanvas {
  const sizes = inEachSize.get(painted) ?? new Map<number, OffscreenCanvas>();
  inEachSize.set(painted, sizes);
  const made = sizes.get(pixels);
  if (made) return made;
  const still = new OffscreenCanvas(pixels, pixels);
  const pen = still.getContext("2d");
  if (!pen) throw new Error("The browser gave no canvas.");
  pen.imageSmoothingQuality = "high";
  pen.drawImage(painted.body, 0, 0, pixels, pixels);
  pen.save();
  // The square of the eyes is the place of the picture, and the drawing is 5% bigger.
  pen.translate(pixels * 0.0238, pixels * 0.0238);
  pen.scale((pixels * 0.9524) / 64, (pixels * 0.9524) / 64);
  drawEyes(pen, drawings[look.class].eyes);
  pen.restore();
  pen.drawImage(painted.hat, 0, 0, pixels, pixels);
  sizes.set(pixels, still);
  return still;
}
