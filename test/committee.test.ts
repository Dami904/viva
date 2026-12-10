// A committee member's one-time key must never sign two different results: that would reveal enough of the key for
// anyone to forge its signature on other results. The guard writes the digest to disk before any signature leaves.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Hex } from "viem";
import { newCommitteeKey, signOnce, AlreadySignedError } from "../src/committee.js";
import { lamportVerify } from "../src/lamport.js";

const SEED: Hex = `0x${"5a".repeat(32)}`;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "viva-committee-"));
const A: Hex = `0x${"aa".repeat(32)}`;
const B: Hex = `0x${"bb".repeat(32)}`;

test("a new key's commitment verifies the signature it later makes", () => {
  const dir = tmp();
  const k = newCommitteeKey(dir, SEED);
  assert.equal(lamportVerify(k.commitment, A, signOnce(dir, SEED, k.label, A)), true);
});

test("every new key gets a fresh label and commitment", () => {
  const dir = tmp();
  const a = newCommitteeKey(dir, SEED);
  const b = newCommitteeKey(dir, SEED);
  assert.notEqual(a.label, b.label);
  assert.notEqual(a.commitment, b.commitment);
});

test("signing the same digest again is allowed and gives the same signature", () => {
  const dir = tmp();
  const k = newCommitteeKey(dir, SEED);
  assert.deepEqual(signOnce(dir, SEED, k.label, A), signOnce(dir, SEED, k.label, A));
});

test("signing a second, different digest with the same key is refused", () => {
  const dir = tmp();
  const k = newCommitteeKey(dir, SEED);
  signOnce(dir, SEED, k.label, A);
  assert.throws(() => signOnce(dir, SEED, k.label, B), AlreadySignedError);
});

test("the record is on disk before the signature is returned, so a crash can't lose it", () => {
  const dir = tmp();
  const k = newCommitteeKey(dir, SEED);
  signOnce(dir, SEED, k.label, A);
  const files = fs.readdirSync(dir).filter((f) => f.includes("signed"));
  assert.equal(files.length, 1);
  assert.match(fs.readFileSync(path.join(dir, files[0]!), "utf8"), new RegExp(A.slice(2)));
});

test("a label this member never made is refused, so a stranger's label can't be signed", () => {
  const dir = tmp();
  assert.throws(() => signOnce(dir, SEED, `0x${"77".repeat(32)}`, A), /no key with label/);
});

test("a malformed digest is refused before anything is recorded, so the key isn't burned", () => {
  const dir = tmp();
  const k = newCommitteeKey(dir, SEED);
  for (const bad of ["0x1234", "nope", `0x${"zz".repeat(32)}`]) assert.throws(() => signOnce(dir, SEED, k.label, bad as Hex), /32-byte/);
  assert.equal(lamportVerify(k.commitment, A, signOnce(dir, SEED, k.label, A)), true);
});

test("the digest is recorded BEFORE signing: a crash while signing still blocks a second digest", () => {
  const dir = tmp();
  const k = newCommitteeKey(dir, SEED);
  const crash = () => {
    throw new Error("crashed while signing");
  };
  assert.throws(() => signOnce(dir, SEED, k.label, A, crash), /crashed/);
  assert.throws(() => signOnce(dir, SEED, k.label, B), AlreadySignedError);
});

test("a seed that doesn't match the key is refused", () => {
  const dir = tmp();
  const k = newCommitteeKey(dir, SEED);
  assert.throws(() => signOnce(dir, `0x${"5b".repeat(32)}`, k.label, A), /seed does not match/);
});

test("a corrupt signing record fails closed", () => {
  const dir = tmp();
  const k = newCommitteeKey(dir, SEED);
  signOnce(dir, SEED, k.label, A);
  const f = fs.readdirSync(dir).find((x) => x.includes("signed") && x.endsWith(".json"))!;
  fs.writeFileSync(path.join(dir, f), "{not json");
  assert.throws(() => signOnce(dir, SEED, k.label, A));
  assert.throws(() => signOnce(dir, SEED, k.label, B));
});
