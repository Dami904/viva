// Offline tests for the protocol core. No network, no secrets.
// Agreement with the deployed contract is checked separately by `pnpm live:parity`.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  canonicalize,
  commitment,
  formatNumber,
  isCanonical,
  isCorrect,
  keyProblem,
  keySeal,
  KIND_EXACT,
  KIND_NUMERIC,
  parseNumber,
  score,
  settle,
  type KeyItem,
  type SettlementInput,
} from "../src/core.js";

const exact = (...accept: string[]): KeyItem => ({ kind: KIND_EXACT, accept, value: 0n, tolerance: 0n });
const num = (value: string, tol = "0"): KeyItem => ({
  kind: KIND_NUMERIC,
  accept: [],
  value: parseNumber(value)!,
  tolerance: parseNumber(tol)!,
});

test("isCanonical matches the contract's alphabet and length", () => {
  for (const ok of ["paris", "-3.5", "", "abcdefghijklmnopqrstuvwxyz012345"]) assert.equal(isCanonical(ok), true, ok);
  for (const bad of ["abcdefghijklmnopqrstuvwxyz0123456", "Paris", "new york", "a,b", "é"]) {
    assert.equal(isCanonical(bad), false, bad);
  }
});

test("parseNumber accepts and rejects the same strings as the contract", () => {
  assert.equal(parseNumber("42"), 42_000_000_000n);
  assert.equal(parseNumber("-3.5"), -3_500_000_000n);
  assert.equal(parseNumber("0.000000001"), 1n);
  assert.equal(parseNumber("999999999999999999.999999999"), 999999999999999999999999999n);
  for (const bad of ["", "-", ".", "1.", ".5", "1.2.3", "1e5", "0.0000000001", "1234567890123456789", "+1", " 1"]) {
    assert.equal(parseNumber(bad), null, JSON.stringify(bad));
  }
});

test("formatNumber round-trips through parseNumber", () => {
  for (const s of ["0", "42", "-3.5", "0.000000001", "1000000.25"]) assert.equal(formatNumber(parseNumber(s)!), s);
});

test("canonicalize is small and predictable", () => {
  const cases: [string, string][] = [
    ["Paris", "paris"],
    ["  **Paris.**  ", "paris"],
    ["`42`", "42"],
    ["1,234,567", "1234567"],
    ["New York", "new-york"],
    ["B", "b"],
    ["-3.50", "-3.50"],
    ["+7", "7"],
    ['"forty_two"', "forty-two"],
  ];
  for (const [raw, want] of cases) assert.deepEqual(canonicalize(raw), { canonical: want }, raw);
});

test("canonicalize refuses instead of guessing", () => {
  assert.equal(canonicalize("São Paulo").canonical, "");
  assert.equal(canonicalize("a/b").canonical, "");
  assert.equal(canonicalize("x".repeat(33)).canonical, "");
  assert.ok(canonicalize("a/b").problem);
  assert.deepEqual(canonicalize(""), { canonical: "" });
});

test("isCorrect: exact, alternatives, numeric tolerance, unopened sections", () => {
  assert.equal(isCorrect(exact("paris", "paris-france"), "paris-france"), true);
  assert.equal(isCorrect(exact("paris"), "rome"), false);
  assert.equal(isCorrect(exact("paris"), ""), false);
  assert.equal(isCorrect(num("42", "0.5"), "41.5"), true);
  assert.equal(isCorrect(num("42", "0.5"), "42.500000001"), false);
  assert.equal(isCorrect(num("42", "0.5"), "forty-two"), false);
  assert.equal(isCorrect(null, "paris"), false, "a section whose key was never opened scores 0");
});

test("score counts correct answers and rejects a sheet of the wrong length", () => {
  const rules = [exact("b"), num("42", "0.5"), null];
  assert.equal(score(rules, ["b", "42.5", "paris"]), 2);
  assert.throws(() => score(rules, ["b"]));
});

test("keyProblem catches keys the contract would refuse to open", () => {
  assert.equal(keyProblem([exact("b"), num("42", "0.5")]), null);
  assert.match(keyProblem([exact("Paris")])!, /not canonical/);
  assert.match(keyProblem([exact()])!, /1 to 4/);
  assert.match(keyProblem([exact("a", "b", "c", "d", "e")])!, /1 to 4/);
  assert.match(keyProblem([{ kind: 3, accept: [], value: 0n, tolerance: 0n }])!, /unknown kind/);
  assert.match(keyProblem([{ kind: KIND_NUMERIC, accept: ["x"], value: 0n, tolerance: 0n }])!, /numeric/);
});

test("seals and commitments are bound to chain, contract, round, section and sender", () => {
  const d = { chainId: 5042002, contract: "0x00000000000000000000000000000000000000aa" as const };
  const salt = `0x${"11".repeat(32)}` as const;
  const a = "0x00000000000000000000000000000000000000a1" as const;
  const b = "0x00000000000000000000000000000000000000b2" as const;
  const key = [exact("b")];
  const base = keySeal(d, 1n, 0, a, salt, key);
  assert.notEqual(base, keySeal({ ...d, chainId: 1 }, 1n, 0, a, salt, key));
  assert.notEqual(base, keySeal({ ...d, contract: b }, 1n, 0, a, salt, key));
  assert.notEqual(base, keySeal(d, 2n, 0, a, salt, key));
  assert.notEqual(base, keySeal(d, 1n, 1, a, salt, key));
  assert.notEqual(base, keySeal(d, 1n, 0, b, salt, key));
  assert.notEqual(base, keySeal(d, 1n, 0, a, salt, [exact("c")]));

  const t = `0x${"22".repeat(32)}` as const;
  const c = commitment(d, 1n, a, salt, ["b", "42"], t);
  assert.notEqual(c, commitment(d, 1n, b, salt, ["b", "42"], t), "a copied commitment belongs to nobody else");
  assert.notEqual(c, commitment(d, 1n, a, salt, ["b", "41"], t));
  assert.notEqual(c, commitment(d, 1n, a, salt, ["b", "42"], salt));
  // ["ab","c"] and ["a","bc"] must not collide
  assert.notEqual(commitment(d, 1n, a, salt, ["ab", "c"], t), commitment(d, 1n, a, salt, ["a", "bc"], t));
});

// ── settlement ──

const A = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as `0x${string}`;
const total = (m: Map<string, bigint>) => [...m.values()].reduce((x, y) => x + y, 0n);

test("settle: the winner takes the prize, everyone else is made whole", () => {
  const r: SettlementInput = {
    sponsor: A(1),
    prize: 5_000_000n,
    stake: 100_000n,
    bond: 1_000_000n,
    cancelled: false,
    sections: [
      { setter: A(2), isSealed: true, keyRevealed: true },
      { setter: A(3), isSealed: true, keyRevealed: true },
    ],
    entrants: [
      { address: A(10), revealed: true, score: 3 },
      { address: A(11), revealed: true, score: 1 },
    ],
  };
  const s = settle(r);
  assert.equal(s.owed.get(A(10)), 5_100_000n);
  assert.equal(s.owed.get(A(11)), 100_000n);
  assert.equal(s.owed.get(A(2)), 1_000_000n);
  assert.equal(s.owed.has(A(1)), false);
  assert.deepEqual(s.winners, [A(10)]);
});

test("settle: an unopened section's bond and a non-revealer's stake go to the winner", () => {
  const s = settle({
    sponsor: A(1),
    prize: 5_000_000n,
    stake: 100_000n,
    bond: 1_000_000n,
    cancelled: false,
    sections: [
      { setter: A(2), isSealed: true, keyRevealed: true },
      { setter: A(3), isSealed: true, keyRevealed: false },
    ],
    entrants: [
      { address: A(10), revealed: true, score: 2 },
      { address: A(11), revealed: false, score: 0 },
    ],
  });
  assert.equal(s.owed.get(A(10)), 100_000n + 5_000_000n + 100_000n + 1_000_000n);
  assert.equal(s.owed.has(A(11)), false);
  assert.equal(s.owed.has(A(3)), false);
});

test("settle: what is owed always equals what was deposited", () => {
  let seed = 12345;
  const rnd = (n: number) => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    return seed % n;
  };
  for (let i = 0; i < 5000; i++) {
    const nSections = 1 + rnd(4);
    const cancelled = rnd(8) === 0;
    const sections = Array.from({ length: nSections }, (_, j) => {
      const isSealed = cancelled ? rnd(2) === 0 : true;
      return { setter: A(100 + j), isSealed, keyRevealed: !cancelled && rnd(3) !== 0 };
    });
    const anyKey = sections.some((s) => s.keyRevealed);
    const entrants = cancelled
      ? []
      : Array.from({ length: rnd(6) }, (_, j) => {
          const revealed = anyKey && rnd(4) !== 0;
          return { address: A(1000 + j), revealed, score: revealed ? rnd(4) : 0 };
        });
    const r: SettlementInput = {
      sponsor: rnd(3) === 0 ? A(100) : A(1), // sometimes the sponsor is also the first setter
      prize: BigInt(1 + rnd(1_000_000)),
      stake: BigInt(1 + rnd(100_000)),
      bond: BigInt(rnd(100_000)),
      cancelled,
      sections,
      entrants,
    };
    const deposited =
      r.prize + r.bond * BigInt(sections.filter((s) => s.isSealed).length) + r.stake * BigInt(entrants.length);
    assert.equal(total(settle(r).owed), deposited, JSON.stringify(r, (_k, v) => (typeof v === "bigint" ? `${v}` : v)));
  }
});
