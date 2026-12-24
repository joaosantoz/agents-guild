import assert from "node:assert/strict";
import test from "node:test";
import { refusePlace, refuseRequestToken, refuseSocketToken } from "../server/security/access.ts";
import { createToken } from "../server/security/token.ts";

const token = createToken();
const access = { allowedOrigins: ["http://127.0.0.1:4317", "https://guild.example.com"], token };
const socketToken = (...protocols: readonly string[]) => refuseSocketToken(protocols.flatMap((value) => ["Sec-WebSocket-Protocol", value]), access);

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
  assert.equal(refuseRequestToken(["Authorization", `Bearer ${token}`], access), null);
  [token, `Basic ${token}`, "Bearer ", `Bearer ${token}x`, `Bearer ${token.slice(1)}`].forEach((value) => assert.equal(refuseRequestToken(["Authorization", value], access), "token", value));
  assert.equal(refuseRequestToken([], access), "token");
  assert.equal(refuseRequestToken(["Authorization", `Bearer ${token}`, "Authorization", `Bearer ${token}`], access), "token");
});

test("a WebSocket needs the protocol of the app and one right token", () => {
  assert.equal(socketToken(`agents-guild, token.${token}`), null);
  assert.equal(socketToken("agents-guild", `token.${token}`), null);
  assert.equal(socketToken(), "token");
  assert.equal(socketToken("agents-guild"), "token");
  assert.equal(socketToken(`token.${token}`), "token");
  assert.equal(socketToken(`agents-guild, ${token}`), "token");
  assert.equal(socketToken("agents-guild, token.wrong"), "token");
  assert.equal(socketToken(`agents-guild, token.${token}, token.wrong`), "token");
  assert.equal(socketToken(`agents-guild, token.${token}`, `token.${token}`), "token");
});
