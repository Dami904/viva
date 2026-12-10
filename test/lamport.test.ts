// Lamport one-time signatures over keccak256: the committee's post-quantum signatures on a round's result.
// The vector at the bottom is repeated in contracts/test/Lamport.t.sol; change both together.

import { test } from "node:test";
import assert from "node:assert/strict";
import { lamportKeys, lamportSign, lamportVerify, LAMPORT_TAG, type LamportSig } from "../src/lamport.js";
import type { Hex } from "viem";

const SEED: Hex = `0x${"11".repeat(32)}`;
const LABEL: Hex = `0x${"22".repeat(32)}`;
const DIGEST: Hex = `0x${"33".repeat(32)}`;
const keys = lamportKeys(SEED, LABEL);

test("a signature verifies against the key's commitment for the digest it signed", () => {
  assert.equal(lamportVerify(keys.commitment, DIGEST, lamportSign(keys, DIGEST)), true);
});

test("the same signature does not verify for any other digest", () => {
  const sig = lamportSign(keys, DIGEST);
  for (const d of [`0x${"34".repeat(32)}`, `0x${"33".repeat(31)}32`, `0x${"b3"}${"33".repeat(31)}`] as Hex[]) {
    assert.equal(lamportVerify(keys.commitment, d, sig), false, d);
  }
});

test("a signature does not verify under another key, label or seed", () => {
  const sig = lamportSign(keys, DIGEST);
  assert.equal(lamportVerify(lamportKeys(SEED, `0x${"23".repeat(32)}`).commitment, DIGEST, sig), false);
  assert.equal(lamportVerify(lamportKeys(`0x${"12".repeat(32)}`, LABEL).commitment, DIGEST, sig), false);
});

test("editing any one word of a signature breaks it", () => {
  const sig = lamportSign(keys, DIGEST);
  for (const part of ["revealed", "other"] as const) {
    for (const i of [0, 1, 128, 255]) {
      const edited: LamportSig = { revealed: [...sig.revealed], other: [...sig.other] };
      edited[part][i] = `0x${"00".repeat(32)}`;
      assert.equal(lamportVerify(keys.commitment, DIGEST, edited), false, `${part}[${i}]`);
    }
  }
});

test("a malformed signature is false, never a throw", () => {
  const sig = lamportSign(keys, DIGEST);
  assert.equal(lamportVerify(keys.commitment, DIGEST, { revealed: sig.revealed.slice(1), other: sig.other }), false);
  assert.equal(lamportVerify(keys.commitment, DIGEST, { revealed: sig.revealed, other: [] }), false);
  assert.equal(lamportVerify(keys.commitment, DIGEST, { revealed: [...sig.revealed.slice(1), "0x12"], other: sig.other }), false);
  assert.equal(lamportVerify(keys.commitment, DIGEST, null as unknown as LamportSig), false);
  assert.equal(lamportVerify(keys.commitment, "0x1234", sig), false);
});

test("signing reveals exactly one of the two secrets per bit", () => {
  const sig = lamportSign(keys, DIGEST);
  const bits = BigInt(DIGEST);
  for (let j = 0; j < 256; j++) {
    const bit = Number((bits >> BigInt(255 - j)) & 1n);
    assert.equal(sig.revealed[j], keys.secret[j]![bit]);
    assert.equal(sig.other[j], keys.public[j]![1 - bit]);
  }
});

test("lamportKeys refuses a seed or label that isn't 32 bytes", () => {
  assert.throws(() => lamportKeys("0x11", LABEL), /32 bytes/);
  assert.throws(() => lamportKeys(SEED, "0x22"), /32 bytes/);
});

test("vector shared with contracts/test/Lamport.t.sol", () => {
  assert.equal(LAMPORT_TAG, "0xb821afbb5dbb78df522cde0f85a6ee600fa0a6d5beb1fb96aa615bd588781d47");
  assert.equal(keys.commitment, "0x1165555630ef6c881335c19dc7a918de695552bce57615843f4d32296f7b41a2");
});
