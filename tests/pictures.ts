type Order = "big" | "little";

const number = (value: number, bytes: number, order: Order) => {
  const buffer = Buffer.alloc(bytes);
  if (order === "big") buffer.writeUIntBE(value, 0, bytes);
  if (order === "little") buffer.writeUIntLE(value, 0, bytes);
  return buffer;
};
const big = (value: number, bytes: number) => number(value, bytes, "big");
const little = (value: number, bytes: number) => number(value, bytes, "little");
const joined = (...parts: readonly (Buffer | string | readonly number[])[]) => Buffer.concat(parts.map((part) => (typeof part === "string" ? Buffer.from(part, "latin1") : Buffer.from(part))));

export function exif(orientation: number, order: Order = "little", kind = 3): Buffer {
  const of = (value: number, bytes: number) => number(value, bytes, order);
  // Another entry comes first, as in a photo.
  return joined(order === "little" ? "II*\0" : "MM\0*", of(8, 4), of(2, 2), of(0x0100, 2), of(3, 2), of(1, 4), of(6, 2), of(0, 2), of(0x0112, 2), of(kind, 2), of(1, 4), of(orientation, 2), of(0, 2), of(0, 4));
}

const chunk = (name: string, data: Buffer) => joined(big(data.length, 4), name, data, big(0, 4));
const pngStart = (width: number, height: number) => joined("\x89PNG\r\n\x1a\n", chunk("IHDR", joined(big(width, 4), big(height, 4), [8, 2, 0, 0, 0])));
export const png = (width: number, height: number, { before, after }: { readonly before?: Buffer; readonly after?: Buffer } = {}) =>
  joined(pngStart(width, height), ...(before ? [chunk("eXIf", before)] : []), chunk("IDAT", Buffer.from("made up")), ...(after ? [chunk("eXIf", after)] : []));

export const segment = (marker: number, data: Buffer | string) => joined([0xff, marker], big(data.length + 2, 2), data);
export const exifSegment = (data: Buffer) => segment(0xe1, joined("Exif\0\0", data));
export const frame = (width: number, height: number, marker = 0xc0) => segment(marker, joined([8], big(height, 2), big(width, 2), [3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1]));
export const jpegOf = (...segments: readonly Buffer[]) => joined([0xff, 0xd8], segment(0xe0, "JFIF\0\x01\x01\0\0\x01\0\x01\0\0"), ...segments, segment(0xda, "\x01\x01\0\0\x3f\0"), "made up");
export const jpeg = (width: number, height: number, orientation?: number) => jpegOf(...(orientation === undefined ? [] : [exifSegment(exif(orientation))]), segment(0xc4, "tables"), frame(width, height));

type Place = { readonly left?: number; readonly top?: number; readonly width: number; readonly height: number };
export const gif = (screenWidth: number, screenHeight: number, { left = 0, top = 0, width, height }: Place, colors = true) =>
  joined("GIF89a", little(screenWidth, 2), little(screenHeight, 2), [colors ? 0x81 : 0, 0, 0], colors ? Buffer.alloc(12, 0x2c) : "", [0x21, 0xf9, 4, 0, 0, 0, 0, 0], [0x21, 0xff, 11], "NETSCAPE2.0", [3, 1, 0, 0, 0], [0x2c], little(left, 2), little(top, 2), little(width, 2), little(height, 2), [0, 2, 0, 0x3b]);

const riff = (name: string, data: Buffer) => joined("RIFF", little(data.length + 12, 4), "WEBP", name, little(data.length, 4), data);
export const webp = {
  lossy: (width: number, height: number) => riff("VP8 ", joined([0x10, 0, 0], [0x9d, 0x01, 0x2a], little(width, 2), little(height, 2))),
  lossless: (width: number, height: number) => riff("VP8L", joined([0x2f], little((width - 1) + (height - 1) * 2 ** 14, 4))),
  extended: (width: number, height: number) => riff("VP8X", joined([8, 0, 0, 0], little(width - 1, 3), little(height - 1, 3))),
};

// One that a decoder opens, of 1 by 1.
export const realPng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
