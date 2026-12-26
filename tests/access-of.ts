import { type Access, createAccess } from "../server/security/access.ts";

export const accessOf = (origin: string, token: string): Access => createAccess({ allowedOrigins: [origin], token, onNewAddress: () => undefined });
