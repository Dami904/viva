// A committee member's keys for one round: a one-time Lamport signing key and a fresh ML-KEM key, saved before
// they are handed to the sponsor, and never replaced.

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { prepareMember, memberSecrets, signAsMember } from "../src/committee-member.js";
import { isValidPublicKey, publicKeyHash } from "../src/pq.js";
import { lamportVerify } from "../src/lamport.js";
import { AlreadySignedError } from "../src/committee.js";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "viva-member-"));
const A = `0x${"aa".repeat(32)}` as const;
const B = `0x${"bb".repeat(32)}` as const;

test("preparing gives a commitment and a usable encryption key, and saves the secrets first", () => {
  const dir = tmp();
  const p = prepareMember(dir);
  assert.ok(isValidPublicKey(p.kemPublicKey));
  const s = memberSecrets(dir, p.label);
  assert.equal(publicKeyHash(s.kem.publicKey), publicKeyHash(p.kemPublicKey));
  assert.equal(s.commitment, p.commitment);
});

test("each round gets fresh keys", () => {
  const dir = tmp();
  const a = prepareMember(dir);
  const b = prepareMember(dir);
  assert.notEqual(a.commitment, b.commitment);
  assert.notEqual(publicKeyHash(a.kemPublicKey), publicKeyHash(b.kemPublicKey));
});

test("a member signs one digest per round key, and the signature verifies", () => {
  const dir = tmp();
  const p = prepareMember(dir);
  const sig = signAsMember(dir, p.label, A);
  assert.equal(lamportVerify(p.commitment, A, sig), true);
  assert.throws(() => signAsMember(dir, p.label, B), AlreadySignedError);
});

test("an unknown label is refused", () => {
  assert.throws(() => memberSecrets(tmp(), `0x${"12".repeat(32)}`), /no committee keys/);
});
