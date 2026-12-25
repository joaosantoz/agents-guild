export type PictureType = "image/png" | "image/jpeg" | "image/gif" | "image/webp";
export type PictureSize = { readonly width: number; readonly height: number };

// Enough for the photos of a phone, which keep a small copy and a color profile before the size.
const longestHeader = 1024 * 1024;

const nameAt = (header: DataView, at: number, length = 4) => String.fromCharCode(...Array.from({ length }, (_, index) => header.getUint8(at + index)));

const isTurned = (orientation: number) => orientation >= 5 && orientation <= 8;
const turnedIf = (isOnItsSide: boolean, { width, height }: PictureSize): PictureSize => (isOnItsSide ? { width: height, height: width } : { width, height });

// A photo with a wrong EXIF is still a photo, and the browser shows it without turning it.
function isOnItsSideIn(header: DataView, start: number, length: number): boolean {
  try {
    const exif = new DataView(header.buffer, header.byteOffset + start, length);
    const isLittle = nameAt(exif, 0) === "II*\0";
    if (!isLittle && nameAt(exif, 0) !== "MM\0*") return false;
    const first = exif.getUint32(4, isLittle);
    const entries = Array.from({ length: exif.getUint16(first, isLittle) }, (_, index) => first + 2 + index * 12);
    const entry = entries.find((at) => exif.getUint16(at, isLittle) === 0x0112);
    return entry !== undefined && exif.getUint16(entry + 2, isLittle) === 3 && isTurned(exif.getUint16(entry + 8, isLittle));
  } catch {
    return false;
  }
}

function sizeOfPng(header: DataView): PictureSize | null {
  if (nameAt(header, 12) !== "IHDR") return null;
  const size = { width: header.getUint32(16), height: header.getUint32(20) };
  // The browser turns it only if the EXIF comes before the pixels.
  for (let at = 8; ; at += header.getUint32(at) + 12) {
    const name = nameAt(header, at + 4);
    if (name === "eXIf") return turnedIf(isOnItsSideIn(header, at + 8, header.getUint32(at)), size);
    if (name === "IDAT") return size;
  }
}

const isFrame = (marker: number) => marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker);

function sizeOfJpeg(header: DataView): PictureSize | null {
  let size: PictureSize | null = null;
  let isOnItsSide: boolean | null = null;
  let at = 2;
  while (header.getUint8(at) === 0xff) {
    const marker = header.getUint8(at + 1);
    if (marker === 0xff) {
      at += 1;
      continue;
    }
    // The pixels begin here, and the EXIF can come after the size.
    if (marker === 0xda) return size && turnedIf(isOnItsSide ?? false, size);
    const length = header.getUint16(at + 2);
    if (length < 2) return null;
    if (isFrame(marker)) size ??= { width: header.getUint16(at + 7), height: header.getUint16(at + 5) };
    // Only the first EXIF counts.
    if (marker === 0xe1 && length >= 8 && nameAt(header, at + 4, 6) === "Exif\0\0") isOnItsSide ??= isOnItsSideIn(header, at + 10, length - 8);
    at += length + 2;
  }
  return null;
}

const colorsIn = (flags: number) => (flags & 0x80 ? 3 * 2 ** ((flags & 7) + 1) : 0);

function sizeOfGif(header: DataView): PictureSize | null {
  let at = 13 + colorsIn(header.getUint8(10));
  while (header.getUint8(at) === 0x21) {
    at += 2;
    while (header.getUint8(at) !== 0) at += header.getUint8(at) + 1;
    at += 1;
  }
  if (header.getUint8(at) !== 0x2c) return null;
  // The browser makes the picture larger when its first frame doesn't fit.
  const [screenWidth, screenHeight, left, top, width, height] = [6, 8, at + 1, at + 3, at + 5, at + 7].map((place) => header.getUint16(place, true)) as [number, number, number, number, number, number];
  return { width: Math.max(screenWidth, left + width), height: Math.max(screenHeight, top + height) };
}

function sizeOfWebp(header: DataView): PictureSize | null {
  const three = (at: number) => header.getUint16(at, true) + header.getUint8(at + 2) * 0x10000;
  const kind = nameAt(header, 12);
  if (kind === "VP8X") return { width: three(24) + 1, height: three(27) + 1 };
  if (kind === "VP8L" && header.getUint8(20) === 0x2f) {
    const bits = header.getUint32(21, true);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (kind === "VP8 " && three(23) === 0x2a019d) return { width: header.getUint16(26, true) & 0x3fff, height: header.getUint16(28, true) & 0x3fff };
  return null;
}

const readers: Readonly<Record<PictureType, (header: DataView) => PictureSize | null>> = { "image/png": sizeOfPng, "image/jpeg": sizeOfJpeg, "image/gif": sizeOfGif, "image/webp": sizeOfWebp };

// The size that the user sees, from the header alone. Null if the header is cut or wrong.
export function pictureSizeOf(type: PictureType, bytes: Uint8Array): PictureSize | null {
  try {
    const size = readers[type](new DataView(bytes.buffer, bytes.byteOffset, Math.min(bytes.length, longestHeader)));
    return size && size.width > 0 && size.height > 0 ? size : null;
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}
