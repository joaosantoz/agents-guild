import assert from "node:assert/strict";
import test from "node:test";
import { signedText } from "../contract/browsers.ts";
import { createKeyProofs, numberLasts, publicKeyOf } from "../server/security/key-proofs.ts";
import { browserKey, signedWith } from "./browser-keys.ts";

const key = browserKey();
const publicKey = publicKeyOf(key.publicKey) ?? assert.fail();

const proof = (number: string, by = key) => ({ number, signed: `text ${number}`, signature: signedWith(by, `text ${number}`), publicKey });

function world() {
  let time = 1000;
  const proofs = createKeyProofs(() => time);
  return { proofs, later: (milliseconds: number) => void (time += milliseconds) };
}

test("a number is good once, with the right key and the text that was signed", () => {
  const { proofs } = world();
  const number = proofs.number();
  assert.equal(proofs.accepts(proof(number, browserKey())), false);
  assert.equal(proofs.accepts({ ...proof(number), signed: "another text" }), false);
  assert.equal(proofs.accepts({ ...proof(number), signature: "" }), false);
  // A wrong signature doesn't use the number.
  assert.equal(proofs.accepts(proof(number)), true);
  assert.equal(proofs.accepts(proof(number)), false);
  assert.notEqual(proofs.number(), proofs.number());
});

test("a used number is refused until it is too old, and a late one always", () => {
  const { proofs, later } = world();
  const [used, late] = [proofs.number(), proofs.number()];
  later(numberLasts - 1);
  assert.equal(proofs.accepts(proof(used)), true);
  assert.equal(proofs.accepts(proof(used)), false);
  later(1);
  assert.equal(proofs.accepts(proof(proofs.number())), true);
  assert.deepEqual([proofs.accepts(proof(used)), proofs.accepts(proof(late))], [false, false]);
});

test("a number of another start, or one that was changed, is refused", () => {
  const { proofs } = world();
  const number = proofs.number();
  const [random = "", at = "", seal = ""] = number.split(".");
  const changed = [world().proofs.number(), `${random}.${Number(at) + 1}.${seal}`, `${random.slice(1)}A.${at}.${seal}`, `${number}=`, `${number}.`, "", "a.b.c"];
  assert.deepEqual(changed.map((other) => proofs.accepts(proof(other))), changed.map(() => false));
  assert.equal(proofs.accepts(proof(number)), true);
});

test("only the 65 bytes of a point of P-256 are a public key", () => {
  const bytes = Buffer.from(key.publicKey, "base64url");
  const changed = (place: number, value: number) => {
    const copy = Buffer.from(bytes);
    copy[place] = value;
    return copy.toString("base64url");
  };
  assert.deepEqual(Buffer.from(publicKey).toString("base64url"), key.publicKey);
  const wrong = ["", bytes.subarray(1).toString("base64url"), Buffer.concat([bytes, Buffer.from([0])]).toString("base64url"), changed(0, 2), changed(64, (bytes[64] ?? 0) ^ 1), Buffer.concat([Buffer.from([4]), Buffer.alloc(64)]).toString("base64url"), `${key.publicKey}=`, bytes.toString("hex"), browserKey("P-384").publicKey, browserKey("secp256k1").publicKey];
  assert.deepEqual(wrong.map(publicKeyOf), wrong.map(() => null));
});

test("the signed text can't be read in two ways", () => {
  assert.equal(signedText("s", "http://127.0.0.1:4317", "n"), '["agents-guild: enter with the key of a browser","s","http://127.0.0.1:4317","n"]');
  assert.notEqual(signedText('a","b', "c", "n"), signedText("a", 'b","c', "n"));
});
