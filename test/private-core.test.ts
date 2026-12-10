// The committee's side of a private round: checking openings against what was sealed, scoring, the digest it
// signs, and the payout rules (a mirror of PrivateExam._owed, so the verifier can check payouts).

import { test } from "node:test";
import assert from "node:assert/strict";
import type { Address, Hex } from "viem";
import { keccak256 } from "viem";
import { KIND_EXACT, KIND_NUMERIC, keySeal, commitment, type KeyItem } from "../src/core.js";
import {
  resultDigest,
  RESULT_TAG,
  keyOpening,
  entryOpening,
  checkKeyOpening,
  checkEntryOpening,
  buildResult,
  privateOwed,
  type PrivateRoundState,
} from "../src/private-core.js";

const D = { chainId: 5042002, contract: "0x5ea1ed0000000000000000000000000000000002" as Address };
const ROUND = 3n;
const SETTER = "0x00000000000000000000000000000000000000a1" as Address;
const ALICE = "0x00000000000000000000000000000000000000b2" as Address;
const BOB = "0x00000000000000000000000000000000000000c3" as Address;
const KEY: KeyItem[] = [
  { kind: KIND_EXACT, accept: ["paris"], value: 0n, tolerance: 0n },
  { kind: KIND_NUMERIC, accept: [], value: 42_000_000_000n, tolerance: 0n },
];
const KEY_SALT: Hex = `0x${"11".repeat(32)}`;
const enc = (s: string) => new TextEncoder().encode(s);

test("result digest: shared vector with contracts/test/PrivateExam.t.sol", () => {
  assert.equal(RESULT_TAG, keccak256(enc("viva-private-result-1")));
  assert.equal(resultDigest(D, 7n, [4, 5, 0], 3n, 3n), "0xfb8b787064b21e1200c704426a129915c8f5c088a0a7d1e3209ed4ee2a279c27");
});

test("result digest changes with every field", () => {
  const base = resultDigest(D, ROUND, [1, 2], 1n, 3n);
  assert.notEqual(resultDigest(D, ROUND, [2, 1], 1n, 3n), base);
  assert.notEqual(resultDigest(D, ROUND, [1, 2], 0n, 3n), base);
  assert.notEqual(resultDigest(D, ROUND, [1, 2], 1n, 1n), base);
  assert.notEqual(resultDigest(D, ROUND + 1n, [1, 2], 1n, 3n), base);
  assert.notEqual(resultDigest({ ...D, chainId: 1 }, ROUND, [1, 2], 1n, 3n), base);
});

test("a key opening that matches the seal gives the key; any change is refused", () => {
  const seal = keySeal(D, ROUND, 0, SETTER, KEY_SALT, KEY);
  const opening = keyOpening(ROUND, 0, KEY_SALT, KEY, "paris is the capital; 6 x 7 = 42");
  const ok = checkKeyOpening(D, ROUND, 0, SETTER, seal, 2, opening);
  assert.ok(ok.ok);
  assert.deepEqual(ok.ok && ok.key, KEY);

  const widened = keyOpening(ROUND, 0, KEY_SALT, [KEY[0]!, { ...KEY[1]!, tolerance: 1_000_000_000n }], "");
  const w = checkKeyOpening(D, ROUND, 0, SETTER, seal, 2, widened);
  assert.ok(!w.ok && /seal/.test(w.problem), "a widened tolerance must not open the seal");
  const other = checkKeyOpening(D, ROUND, 1, SETTER, seal, 2, keyOpening(ROUND, 1, KEY_SALT, KEY, ""));
  assert.equal(other.ok, false);
  const short = checkKeyOpening(D, ROUND, 0, SETTER, keySeal(D, ROUND, 0, SETTER, KEY_SALT, [KEY[0]!]), 2, keyOpening(ROUND, 0, KEY_SALT, [KEY[0]!], ""));
  assert.equal(short.ok, false); // the sealed section has 2 questions
  assert.equal(checkKeyOpening(D, ROUND, 0, SETTER, seal, 2, enc("not json")).ok, false);
});

test("an entry opening that matches the commitment gives the answers; any change is refused", () => {
  const transcript = enc('{"model":"m","items":[]}');
  const salt: Hex = `0x${"22".repeat(32)}`;
  const c = commitment(D, ROUND, ALICE, salt, ["paris", "41"], keccak256(transcript));
  const ok = checkEntryOpening(D, ROUND, ALICE, c, 2, entryOpening(ROUND, ALICE, salt, ["paris", "41"], transcript));
  assert.ok(ok.ok);
  assert.deepEqual(ok.ok && ok.answers, ["paris", "41"]);

  assert.equal(checkEntryOpening(D, ROUND, ALICE, c, 2, entryOpening(ROUND, ALICE, salt, ["paris", "42"], transcript)).ok, false);
  assert.equal(checkEntryOpening(D, ROUND, BOB, c, 2, entryOpening(ROUND, BOB, salt, ["paris", "41"], transcript)).ok, false);
  assert.equal(checkEntryOpening(D, ROUND, ALICE, c, 2, entryOpening(ROUND, ALICE, salt, ["paris", "41"], enc("edited"))).ok, false);
  // a sheet of the wrong length or with a non-canonical answer is refused even if it matches its commitment
  const c3 = commitment(D, ROUND, ALICE, salt, ["paris", "41", "x"], keccak256(transcript));
  assert.equal(checkEntryOpening(D, ROUND, ALICE, c3, 2, entryOpening(ROUND, ALICE, salt, ["paris", "41", "x"], transcript)).ok, false);
  const cBad = commitment(D, ROUND, ALICE, salt, ["Paris", "41"], keccak256(transcript));
  assert.equal(checkEntryOpening(D, ROUND, ALICE, cBad, 2, entryOpening(ROUND, ALICE, salt, ["Paris", "41"], transcript)).ok, false);
});

test("buildResult scores accepted openings against accepted keys, section by section", () => {
  const sections = [{ count: 2, key: KEY }, { count: 1, key: null }]; // section 1's key was refused
  const r = buildResult(sections, [
    { answers: ["paris", "42", "x"] },
    { answers: ["rome", "42", "y"] },
    null, // never opened, or refused
  ]);
  assert.deepEqual(r.scores, [2, 1, 0]);
  assert.equal(r.keyOkBits, 1n);
  assert.equal(r.openedOkBits, 3n);
});

const base: PrivateRoundState = {
  sponsor: "0x5000000000000000000000000000000000000000" as Address,
  setters: ["0x5e00000000000000000000000000000000000001" as Address, "0x5e00000000000000000000000000000000000002" as Address],
  entrants: [ALICE, BOB, "0x00000000000000000000000000000000000000d4" as Address],
  prize: 5_000_000n,
  stake: 100_000n,
  bond: 1_000_000n,
  cancelled: false,
  finalized: true,
  scores: [4, 5, 0],
  keyOkBits: 3n,
  openedOkBits: 3n,
};

function total(s: PrivateRoundState) {
  const everyone = new Set<Address>([s.sponsor, ...s.setters, ...s.entrants]);
  let sum = 0n;
  for (const a of everyone) sum += privateOwed(s, a);
  return sum;
}
const paidIn = (s: PrivateRoundState) => s.prize + s.stake * BigInt(s.entrants.length) + s.bond * BigInt(s.setters.length);

test("payouts mirror the contract and always add up to what was paid in", () => {
  assert.equal(privateOwed(base, BOB), 100_000n + 5_000_000n + 100_000n); // the third entrant's stake is forfeited
  assert.equal(privateOwed(base, ALICE), 100_000n);
  assert.equal(privateOwed(base, base.setters[0]!), 1_000_000n);
  for (const s of [
    base,
    { ...base, keyOkBits: 1n },
    { ...base, openedOkBits: 0n, scores: [0, 0, 0] },
    { ...base, scores: [5, 5, 0], prize: 5_000_001n },
    { ...base, finalized: false, cancelled: true },
  ]) {
    assert.equal(total(s), paidIn(s), JSON.stringify(s, (_, v) => (typeof v === "bigint" ? v.toString() : v)));
  }
});

test("malformed openings are refused, never a crash", () => {
  const seal = keySeal(D, ROUND, 0, SETTER, KEY_SALT, KEY);
  const raw = (o: unknown) => enc(JSON.stringify(o));
  const good = { v: "viva-key-opening-1", roundId: "3", section: 0, keySalt: KEY_SALT, reasons: "" };
  for (const key of [null, "x", [null], [{ kind: 1 }], [{ kind: 1, accept: "paris", value: "0", tolerance: "0" }], [{ kind: 2, accept: [], value: "1e9", tolerance: "0" }], [{ kind: 2, accept: [], value: "1", tolerance: "-1" }]]) {
    const r = checkKeyOpening(D, ROUND, 0, SETTER, seal, 2, raw({ ...good, key }));
    assert.equal(r.ok, false, JSON.stringify(key));
  }
  const c = commitment(D, ROUND, ALICE, KEY_SALT, ["a"], keccak256(enc("t")));
  const entry = { v: "viva-entry-opening-1", roundId: "3", entrant: ALICE, salt: KEY_SALT, transcript: "dA==" };
  for (const answers of [null, "a", [1], [null]]) {
    assert.equal(checkEntryOpening(D, ROUND, ALICE, c, 1, raw({ ...entry, answers })).ok, false, JSON.stringify(answers));
  }
  assert.equal(checkEntryOpening(D, ROUND, ALICE, c, 1, raw({ ...entry, answers: ["a"], transcript: "!!" })).ok, false);
  assert.equal(checkEntryOpening(D, ROUND, ALICE, c, 1, new Uint8Array([0xff, 0xfe])).ok, false);
});

test("payouts add up to what was paid in, over many random rounds", () => {
  let seed = 7;
  const rnd = (n: number) => ((seed = (seed * 1103515245 + 12345) % 2 ** 31), seed % n);
  for (let k = 0; k < 2000; k++) {
    const n = 1 + rnd(5);
    const entrants = Array.from({ length: n }, (_, i) => `0x${(0xe0 + i).toString(16).padStart(40, "0")}` as Address);
    const openedOkBits = BigInt(rnd(2 ** n));
    const s: PrivateRoundState = {
      ...base,
      entrants,
      prize: BigInt(1 + rnd(10_000_000)),
      stake: BigInt(1 + rnd(1_000_000)),
      bond: BigInt(rnd(1_000_000)),
      cancelled: rnd(6) === 0,
      keyOkBits: BigInt(rnd(4)),
      openedOkBits,
      scores: entrants.map((_, i) => (((openedOkBits >> BigInt(i)) & 1n) === 1n ? rnd(6) : 0)),
    };
    s.finalized = !s.cancelled;
    assert.equal(total(s), paidIn(s), `case ${k}`);
  }
});

test("a large transcript makes an opening that still checks", () => {
  const transcript = new Uint8Array(300_000).fill(65);
  const salt: Hex = `0x${"44".repeat(32)}`;
  const c = commitment(D, ROUND, ALICE, salt, ["a"], keccak256(transcript));
  const r = checkEntryOpening(D, ROUND, ALICE, c, 1, entryOpening(ROUND, ALICE, salt, ["a"], transcript));
  assert.ok(r.ok);
});

test("a cancelled round refunds only the setters who sealed (matching the contract)", () => {
  const s: PrivateRoundState = { ...base, finalized: false, cancelled: true, sealed: [true, false] };
  assert.equal(privateOwed(s, s.setters[0]!), s.bond);
  assert.equal(privateOwed(s, s.setters[1]!), 0n);
  assert.equal(total(s), s.prize + s.stake * BigInt(s.entrants.length) + s.bond);
});

test("seal and commitment vectors shared with contracts/test/PrivateExam.t.sol", () => {
  const salt: Hex = `0x${"33".repeat(32)}`;
  const key: KeyItem[] = [{ kind: KIND_EXACT, accept: ["paris"], value: 0n, tolerance: 0n }];
  assert.equal(keySeal(D, 7n, 1, "0x00000000000000000000000000000000000000a1", salt, key), "0xb15c4e575f1dde7dc11584d8cb231ccee013a8b82aaca62fb82a81f3223f2401");
  assert.equal(
    commitment(D, 7n, "0x00000000000000000000000000000000000000b2", salt, ["paris", "41"], `0x${"22".repeat(32)}`),
    "0x7c0aa52ae10a6e42e923e1376886b0f1fb87cd60c8e9206cae1ddb173d2f7b2c",
  );
});
