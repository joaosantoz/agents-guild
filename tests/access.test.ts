import assert from "node:assert/strict";
import test from "node:test";
import { createAccess, entryOfRequest, entryOfSocket, refusePlace } from "../server/security/access.ts";
import { createToken } from "../server/security/token.ts";

const token = createToken();
const allowedOrigins = ["http://127.0.0.1:4317", "https://guild.example.com"];
const access = createAccess({ allowedOrigins, token, onNewAddress: () => undefined });
const askerOf = (...headers: readonly string[]) => entryOfRequest(headers, access)?.asker.kind ?? null;
const socketToken = (...protocols: readonly string[]) => entryOfSocket(protocols.flatMap((value) => ["Sec-WebSocket-Protocol", value]), access)?.asker.kind ?? null;

test("a token has 32 random bytes", () => {
  assert.equal(Buffer.from(token, "base64url").length, 32);
  assert.match(token, /^[\w-]{43}$/);
  assert.notEqual(createToken(), token);
});

test("only one Host of the list is accepted", () => {
  assert.equal(refusePlace(["Host", "127.0.0.1:4317"], access, false), null);
  assert.equal(refusePlace(["hOST", "guild.example.com"], access, false), null);
  ["127.0.0.1", "localhost:4317", "127.0.0.1:4318", "guild.example.com:443", "guild.example.com:4317", "evil.example.com", ""].forEach((host) => assert.equal(refusePlace(["Host", host], access, false), "host", host));
  assert.equal(refusePlace([], access, false), "host");
  assert.equal(refusePlace(["Host", "127.0.0.1:4317", "Host", "127.0.0.1:4317"], access, false), "host");
});

test("a value that says Host isn't taken for the name of a header", () => {
  assert.equal(refusePlace(["X-Name", "Host", "127.0.0.1:4317", "x"], access, false), "host");
});

test("only one Origin of the list is accepted, and it may be missing only where the server says", () => {
  const origin = (...values: readonly string[]) => refusePlace(["Host", "127.0.0.1:4317", ...values.flatMap((value) => ["Origin", value])], access, true);
  assert.equal(origin("http://127.0.0.1:4317"), null);
  assert.equal(origin("https://guild.example.com"), null);
  ["null", "", "https://127.0.0.1:4317", "http://127.0.0.1:4317/", "http://guild.example.com", "https://evil.example.com"].forEach((value) => assert.equal(origin(value), "origin", value));
  assert.equal(origin(), "origin");
  assert.equal(origin("http://127.0.0.1:4317", "http://127.0.0.1:4317"), "origin");
  assert.equal(refusePlace(["Host", "127.0.0.1:4317"], access, false), null);
  assert.equal(refusePlace(["Host", "127.0.0.1:4317", "Origin", "https://evil.example.com"], access, false), "origin");
});

test("a request needs one right token", () => {
  assert.equal(askerOf("Authorization", `Bearer ${token}`), "address");
  [token, `Basic ${token}`, "Bearer ", `Bearer ${token}x`, `Bearer ${token.slice(1)}`].forEach((value) => assert.equal(askerOf("Authorization", value), null, value));
  assert.equal(askerOf(), null);
  assert.equal(askerOf("Authorization", `Bearer ${token}`, "Authorization", `Bearer ${token}`), null);
});

test("a WebSocket needs the protocol of the app and one right token", () => {
  assert.equal(socketToken(`agents-guild, token.${token}`), "address");
  assert.equal(socketToken("agents-guild", `token.${token}`), "address");
  assert.equal(socketToken(), null);
  assert.equal(socketToken("agents-guild"), null);
  assert.equal(socketToken(`token.${token}`), null);
  assert.equal(socketToken(`agents-guild, ${token}`), null);
  assert.equal(socketToken("agents-guild, token.wrong"), null);
  assert.equal(socketToken(`agents-guild, token.${token}, token.wrong`), null);
  assert.equal(socketToken(`agents-guild, token.${token}`, `token.${token}`), null);
});

test("each entry has its own token, and ending one leaves the others", () => {
  const { entries } = createAccess({ allowedOrigins, token, onNewAddress: () => undefined });
  const first = entries.open({ kind: "browser", browser: 1 });
  const second = entries.open({ kind: "browser", browser: 2 });
  assert.notEqual(first.token, second.token);
  assert.equal(entries.entryOf(first.token), first.entry);
  const ended: string[] = [];
  entries.hold(first.entry, { end: () => void ended.push("first") });
  entries.hold(first.entry, { end: () => void ended.push("forgotten") })();
  entries.hold(second.entry, { end: () => void ended.push("second") });
  entries.end(first.entry);
  assert.deepEqual([ended, entries.isOpen(first.entry), entries.entryOf(first.token)], [["first"], false, null]);
  assert.deepEqual([entries.isOpen(second.entry), entries.entryOf(second.token), entries.entryOf(token)?.asker], [true, second.entry, { kind: "address" }]);
  entries.end(first.entry);
  entries.hold(first.entry, { end: () => void ended.push("late") });
  assert.deepEqual(ended, ["first", "late"]);
});

test("a new address ends the old one before anybody hears of it, and only the new token enters", () => {
  const seen: unknown[] = [];
  const own = createAccess({ allowedOrigins, token, onNewAddress: (next) => void seen.push([next, own.entries.entryOf(token)]) });
  const browser = own.entries.open({ kind: "browser", browser: 1 });
  const old = own.entries.entryOf(token) ?? assert.fail();
  own.entries.hold(old, { end: () => void seen.push("ended") });
  const next = own.renewAddress();
  assert.deepEqual(seen, ["ended", [next, null]]);
  assert.match(next, /^[\w-]{43}$/);
  assert.deepEqual([own.entries.isOpen(old), own.entries.entryOf(next)?.asker, own.entries.isOpen(browser.entry)], [false, { kind: "address" }, true]);
  own.renewAddress();
  assert.equal(own.entries.entryOf(next), null);
});
