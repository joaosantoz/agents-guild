import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export const createToken = (): string => randomBytes(32).toString("base64url");

const digestOf = (text: string) => createHash("sha256").update(text).digest();

export const isSameToken = (token: string, candidate: string): boolean => timingSafeEqual(digestOf(token), digestOf(candidate));
