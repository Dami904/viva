import { test } from "node:test";
import assert from "node:assert/strict";
import {
  pqKeyPair,
  sealFor,
  openAs,
  parseEnvelope,
  EnvelopeError,
  type Envelope,
} from "../src/pq.js";

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);
const seed = (n: number) => new Uint8Array(64).fill(n);

const alice = { id: "0x00000000000000000000000000000000000000a1", ...pqKeyPair(seed(1)) };
const bob = { id: "0x00000000000000000000000000000000000000b2", ...pqKeyPair(seed(2)) };
const carol = { id: "0x00000000000000000000000000000000000000c3", ...pqKeyPair(seed(3)) };
const CONTEXT = "viva-pq-1/test/round-3/questions/0";

function sealed(): Envelope {
  return sealFor(enc("q1: what is 6 x 7? answer: 42"), [alice, bob], CONTEXT);
}

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    assert.ok(e instanceof EnvelopeError, `expected EnvelopeError, got ${String(e)}`);
    return e.code;
  }
  assert.fail("expected a throw");
};

test("keys come from the seed: the same seed gives the same key pair", () => {
  assert.deepEqual(pqKeyPair(seed(1)).publicKey, alice.publicKey);
  assert.notDeepEqual(pqKeyPair(seed(4)).publicKey, alice.publicKey);
  assert.equal(alice.publicKey.length, 1184); // ML-KEM-768
  assert.throws(() => pqKeyPair(new Uint8Array(32)), /64-byte seed/);
});

test("every recipient opens the same plaintext", () => {
  const env = sealed();
  assert.equal(dec(openAs(env, alice.id, alice.secretKey, CONTEXT)), "q1: what is 6 x 7? answer: 42");
  assert.equal(dec(openAs(env, bob.id, bob.secretKey, CONTEXT)), "q1: what is 6 x 7? answer: 42");
});

test("the plaintext appears nowhere in the envelope", () => {
  const text = JSON.stringify(sealed());
  for (const piece of ["6 x 7", "answer: 42", "what is"]) assert.ok(!text.includes(piece), piece);
  // nor in its base64 form, at any of the three alignments
  for (let i = 0; i < 3; i++) {
    const b = Buffer.from("x".repeat(i) + "answer: 42").toString("base64").slice(4, -4);
    assert.ok(!text.includes(b), b);
  }
});

test("someone not on the list cannot open it", () => {
  assert.equal(code(() => openAs(sealed(), carol.id, carol.secretKey, CONTEXT)), "not_a_recipient");
});

test("a listed id with the wrong secret key cannot open it", () => {
  assert.equal(code(() => openAs(sealed(), alice.id, carol.secretKey, CONTEXT)), "cannot_open");
});

test("an envelope sealed for one context does not open in another", () => {
  assert.equal(code(() => openAs(sealed(), alice.id, alice.secretKey, CONTEXT + "x")), "cannot_open");
});

test("any edit to the body, a wrapped key or a KEM ciphertext is detected", () => {
  const flip = (b64: string) => {
    const b = Buffer.from(b64, "base64");
    b[b.length >> 1] ^= 1;
    return b.toString("base64");
  };
  const env = sealed();
  assert.equal(code(() => openAs({ ...env, body: flip(env.body) }, alice.id, alice.secretKey, CONTEXT)), "cannot_open");
  const r0 = env.recipients[0]!;
  const wrap = { ...env, recipients: [{ ...r0, wrap: flip(r0.wrap) }, env.recipients[1]!] };
  assert.equal(code(() => openAs(wrap, alice.id, alice.secretKey, CONTEXT)), "cannot_open");
  const kem = { ...env, recipients: [{ ...r0, kem: flip(r0.kem) }, env.recipients[1]!] };
  assert.equal(code(() => openAs(kem, alice.id, alice.secretKey, CONTEXT)), "cannot_open");
});

test("a recipient entry copied under another id does not open for that id", () => {
  const env = sealed();
  const moved = { ...env, recipients: [{ ...env.recipients[0]!, id: carol.id }] };
  assert.equal(code(() => openAs(moved, carol.id, alice.secretKey, CONTEXT)), "cannot_open");
});

test("sealing refuses no recipients, duplicate ids and malformed keys", () => {
  assert.equal(code(() => sealFor(enc("x"), [], CONTEXT)), "bad_recipients");
  assert.equal(code(() => sealFor(enc("x"), [alice, { ...bob, id: alice.id }], CONTEXT)), "bad_recipients");
  assert.equal(code(() => sealFor(enc("x"), [{ id: "z", publicKey: new Uint8Array(10) }], CONTEXT)), "bad_recipients");
  assert.equal(code(() => sealFor(enc("x"), [alice], "")), "bad_context");
});

test("two seals of the same plaintext differ (fresh randomness each time)", () => {
  assert.notEqual(sealed().body, sealed().body);
});

test("parseEnvelope accepts a sealed envelope's JSON and refuses anything malformed, never crashing", () => {
  const env = sealed();
  assert.deepEqual(parseEnvelope(JSON.stringify(env)), env);
  const bad: unknown[] = [
    "not json",
    "null",
    "[]",
    JSON.stringify({ ...env, v: "viva-pq-0" }),
    JSON.stringify({ ...env, recipients: "x" }),
    JSON.stringify({ ...env, recipients: [] }),
    JSON.stringify({ ...env, recipients: [{ id: 1 }] }),
    JSON.stringify({ ...env, body: 7 }),
    JSON.stringify({ ...env, nonce: "!!" }),
    JSON.stringify({ ...env, context: "" }),
    JSON.stringify({ ...env, extra: 1 }),
  ];
  for (const b of bad) assert.equal(code(() => parseEnvelope(b as string)), "envelope_invalid", String(b).slice(0, 40));
});

test("large payloads (1 MB) seal and open without overflowing the stack", async () => {
  const { sealFor, openAs, pqKeyPair, parseEnvelope } = await import("../src/pq.js");
  const k = pqKeyPair(new Uint8Array(64).fill(9));
  const big = new Uint8Array(1_000_000).map((_, i) => i % 251);
  const env = parseEnvelope(JSON.stringify(sealFor(big, [{ id: "a", publicKey: k.publicKey }], "ctx")));
  assert.deepEqual(openAs(env, "a", k.secretKey, "ctx"), big);
});

test("isValidPublicKey accepts real keys and refuses junk of the right length", async () => {
  const { isValidPublicKey, pqKeyPair } = await import("../src/pq.js");
  assert.equal(isValidPublicKey(pqKeyPair(new Uint8Array(64).fill(1)).publicKey), true);
  assert.equal(isValidPublicKey(new Uint8Array(1184).fill(0xff)), false);
  assert.equal(isValidPublicKey(new Uint8Array(1183)), false);
});
