import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { signedText } from "../contract/browsers.ts";

export type BrowserKey = { readonly publicKey: string; readonly privateKey: KeyObject };

export function browserKey(curve = "P-256"): BrowserKey {
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: curve });
  const { x = "", y = "" } = publicKey.export({ format: "jwk" });
  return { publicKey: Buffer.concat([Buffer.from([4]), Buffer.from(x, "base64url"), Buffer.from(y, "base64url")]).toString("base64url"), privateKey };
}

export const signedWith = ({ privateKey }: BrowserKey, text: string): string => sign("sha256", Buffer.from(text), { key: privateKey, dsaEncoding: "ieee-p1363" }).toString("base64url");

export const signatureOf = (key: BrowserKey, server: string, origin: string, number: string): string => signedWith(key, signedText(server, origin, number));
