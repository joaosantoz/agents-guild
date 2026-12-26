import { createHmac, createPublicKey, randomBytes, timingSafeEqual, verify, type KeyObject } from "node:crypto";

export const numberLasts = 60_000;

const keyBytes = 65;
const signatureBytes = 64;
const uncompressed = 4;
const numberForm = /^([\w-]{43})\.(\d{1,15})\.([\w-]{43})$/;

// Only the one form that these bytes have.
function bytesOf(text: string, length: number): Buffer | null {
  const bytes = Buffer.from(text, "base64url");
  return bytes.length === length && bytes.toString("base64url") === text ? bytes : null;
}

function keyFrom(bytes: Uint8Array): KeyObject | null {
  if (bytes.length !== keyBytes || bytes[0] !== uncompressed) return null;
  const part = (from: number) => Buffer.from(bytes.subarray(from, from + 32)).toString("base64url");
  try {
    return createPublicKey({ key: { kty: "EC", crv: "P-256", x: part(1), y: part(33) }, format: "jwk" });
  } catch {
    return null;
  }
}

// The bytes of a P-256 public key, or null for anything else, such as a point outside the curve.
export function publicKeyOf(text: string): Uint8Array | null {
  const bytes = bytesOf(text, keyBytes);
  return bytes && keyFrom(bytes) ? bytes : null;
}

export type Proof = { readonly number: string; readonly signed: string; readonly signature: string; readonly publicKey: Uint8Array };

export type KeyProofs = {
  readonly number: () => string;
  // A number with a right signature counts once.
  readonly accepts: (proof: Proof) => boolean;
};

// The server keeps nothing for a number that it gives, so another program can't fill the memory or use up the numbers. `now` never goes back.
export function createKeyProofs(now: () => number): KeyProofs {
  const secret = randomBytes(32);
  const used = new Map<string, number>();
  const sealOf = (text: string) => createHmac("sha256", secret).update(text).digest();

  const givenAt = (number: string): number | null => {
    const [, random = "", at = "", seal = ""] = numberForm.exec(number) ?? [];
    const bytes = bytesOf(seal, 32);
    return bytes && timingSafeEqual(bytes, sealOf(`${random}.${at}`)) ? Number(at) : null;
  };

  return {
    number: () => {
      const text = `${randomBytes(32).toString("base64url")}.${Math.floor(now())}`;
      return `${text}.${sealOf(text).toString("base64url")}`;
    },
    accepts: ({ number, signed, signature, publicKey }) => {
      const at = givenAt(number);
      if (at === null || now() - at >= numberLasts || used.has(number)) return false;
      const key = keyFrom(publicKey);
      const bytes = bytesOf(signature, signatureBytes);
      if (!key || !bytes || !verify("sha256", Buffer.from(signed), { key, dsaEncoding: "ieee-p1363" }, bytes)) return false;
      [...used].filter(([, since]) => now() - since >= numberLasts).forEach(([old]) => used.delete(old));
      used.set(number, at);
      return true;
    },
  };
}
