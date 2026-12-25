type Rgb = readonly [number, number, number];

// A file of a drawing has these gray squares side by side.
const squares = { light: 0, shine: 1, tone: 2, fixed: 3, shape: 4 } as const;
export const squaresInFile = Object.keys(squares).length;

const black: Rgb = [0, 0, 0];
const white: Rgb = [1, 1, 1];

const toLinear = (value: number): number => (value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
const fromLinear = (value: number): number => (value <= 0.0031308 ? 12.92 * value : 1.055 * value ** (1 / 2.4) - 0.055);
const mapped = ([red, green, blue]: Rgb, change: (value: number) => number): Rgb => [change(red), change(green), change(blue)];

function linearOf(hex: string): Rgb {
  const value = Number.parseInt(hex.slice(1), 16);
  return mapped([value >> 16, (value >> 8) & 255, value & 255], (channel) => toLinear(channel / 255));
}

function toOklab([red, green, blue]: Rgb): Rgb {
  const long = Math.cbrt(0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue);
  const medium = Math.cbrt(0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue);
  const short = Math.cbrt(0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue);
  return [
    0.2104542553 * long + 0.793617785 * medium - 0.0040720468 * short,
    1.9779984951 * long - 2.428592205 * medium + 0.4505937099 * short,
    0.0259040371 * long + 0.7827717662 * medium - 0.808675766 * short,
  ];
}

function fromOklab([lightness, green, blue]: Rgb): Rgb {
  const long = (lightness + 0.3963377774 * green + 0.2158037573 * blue) ** 3;
  const medium = (lightness - 0.1055613458 * green - 0.0638541728 * blue) ** 3;
  const short = (lightness - 0.0894841775 * green - 1.291485548 * blue) ** 3;
  return mapped(
    [4.0767416621 * long - 3.3077115913 * medium + 0.2309699292 * short, -1.2684380046 * long + 2.6097574011 * medium - 0.3413193965 * short, -0.0041960863 * long - 0.7034186147 * medium + 1.707614701 * short],
    (value) => Math.min(1, Math.max(0, value)),
  );
}

const between = (from: Rgb, to: Rgb, part: number): Rgb => [from[0] + (to[0] - from[0]) * part, from[1] + (to[1] - from[1]) * part, from[2] + (to[2] - from[2]) * part];
const mixed = (color: Rgb, part: number, other: Rgb): Rgb => fromOklab(between(toOklab(other), toOklab(color), part));

// From the darkest tone of the clay to the lightest, with the color of the bot in the middle.
function tonesOf(hex: string): readonly Rgb[] {
  const color = linearOf(hex);
  const stops: readonly (readonly [number, Rgb])[] = [
    [0, linearOf("#121214")],
    [0.12, mixed(color, 0.3, black)],
    [0.27, mixed(color, 0.74, black)],
    [0.5, color],
    [0.76, mixed(color, 0.42, white)],
    [0.86, mixed(color, 0.26, white)],
    [1, linearOf("#fbf7ec")],
  ];
  return Array.from({ length: 256 }, (_, index) => {
    const tone = index / 255;
    const at = Math.max(1, stops.findIndex(([place]) => tone <= place));
    const [[start, from] = [0, black], [end, to] = [1, white]] = stops.slice(at - 1, at + 1);
    return between(from, to, (tone - start) / (end - start));
  });
}

// The light of the clay over one color, as in a photo: the shadow is deeper in the dark colors, and the brightest parts don't burn.
function lit(color: number, light: number, shine: number): number {
  const value = (Math.max(color, 0.001) ** (1.16 + 0.3 * (1 - Math.min(light, 1))) * light * 1.12 + shine * 0.85) * 0.8;
  return 255 * Math.min(1, fromLinear((value * (1 + value / 9)) / (1 + value * 0.55)));
}

// `drawing` has the pixels of a whole file, and the answer has the ones of one square of `size`.
export function paint(drawing: Uint8ClampedArray, size: number, color: string, fixedColors: readonly string[]): Uint8ClampedArray<ArrayBuffer> {
  const tones = tonesOf(color);
  const fixed = fixedColors.map(linearOf);
  const pixels = new Uint8ClampedArray(size * size * 4);
  const rowLength = size * squaresInFile;
  for (let index = 0; index < size * size; index += 1) {
    const start = Math.floor(index / size) * rowLength + (index % size);
    const valueIn = (square: number): number => drawing[(start + square * size) * 4] ?? 0;
    const shape = valueIn(squares.shape);
    if (shape <= 1) continue;
    const tone = valueIn(squares.tone);
    const isFixed = valueIn(squares.fixed) / 255;
    const own = tones[tone] ?? black;
    const other = fixed[Math.min(fixed.length - 1, Math.floor((tone / 255) * fixed.length))] ?? black;
    const light = (valueIn(squares.light) / 255) ** 2 * 3;
    const shine = (valueIn(squares.shine) / 255) ** 2 * 3;
    const at = index * 4;
    for (const channel of [0, 1, 2] as const) pixels[at + channel] = lit(own[channel] * (1 - isFixed) + other[channel] * isFixed, light, shine);
    pixels[at + 3] = shape;
  }
  return pixels;
}
