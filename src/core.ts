// Protocol core: canonical answers, number parsing, hashing and scoring.
// Every function here must give the same result as contracts/src/SealedExam.sol. test/core.test.ts checks
// that against the deployed contract.

import { encodeAbiParameters, keccak256, type Address, type Hex } from "viem";

export const MAX_SECTIONS = 8;
export const MAX_QUESTIONS = 64;
export const MAX_ALTERNATIVES = 4;
export const MAX_ANSWER_BYTES = 32;
export const NUMERIC_SCALE = 10n ** 9n;
export const MAX_NUMERIC = 10n ** 27n;

export const KIND_EXACT = 1;
export const KIND_NUMERIC = 2;

/** One question's answer rule, as sealed and opened on Arc. */
export interface KeyItem {
  kind: number;
  /** EXACT: 1 to 4 canonical strings. NUMERIC: empty. */
  accept: string[];
  /** NUMERIC: the answer, 9-decimal fixed point. EXACT: 0. */
  value: bigint;
  /** NUMERIC: allowed distance from `value`, 9-decimal fixed point. EXACT: 0. */
  tolerance: bigint;
}

const CANONICAL = /^[a-z0-9.-]{0,32}$/;
const NUMBER = /^(-?)(\d{1,18})(?:\.(\d{1,9}))?$/;

/** 0 to 32 bytes from a-z, 0-9, '.' and '-'. */
export function isCanonical(s: string): boolean {
  return CANONICAL.test(s);
}

/** A canonical decimal as 9-decimal fixed point, or null. Same grammar as the contract's parser. */
export function parseNumber(s: string): bigint | null {
  const m = NUMBER.exec(s);
  if (!m) return null;
  const whole = BigInt(m[2]!) * NUMERIC_SCALE;
  const frac = m[3] ? BigInt(m[3].padEnd(9, "0")) : 0n;
  const v = whole + frac;
  return m[1] ? -v : v;
}

/** A decimal string for a 9-decimal fixed-point value, without trailing zeros. */
export function formatNumber(v: bigint): string {
  const neg = v < 0n;
  const abs = neg ? -v : v;
  const whole = abs / NUMERIC_SCALE;
  const frac = (abs % NUMERIC_SCALE).toString().padStart(9, "0").replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? `.${frac}` : ""}`;
}

export interface Canonicalized {
  /** What will be committed. Empty when the raw text can't be made canonical. */
  canonical: string;
  /** Why the result is empty, when it is. */
  problem?: string;
}

/**
 * Turn a model's final answer into canonical form. Deliberately small and predictable: trim, drop one trailing
 * full stop, strip surrounding quotes and markdown emphasis, lower-case, drop thousands separators, turn runs of
 * spaces and underscores into '-'. Anything still outside the alphabet becomes "no answer", never a guess.
 */
export function canonicalize(raw: string): Canonicalized {
  let s = raw.trim();
  s = s.replace(/^[`"'*_\s]+|[`"'*_\s]+$/g, "");
  if (s.endsWith(".")) s = s.slice(0, -1);
  s = s.replace(/^[`"'*_\s]+|[`"'*_\s]+$/g, "");
  s = s.toLowerCase();
  s = s.replace(/(?<=\d),(?=\d{3}(\D|$))/g, "");
  s = s.replace(/[\s_]+/g, "-");
  if (s.startsWith("+") && /^\+\d/.test(s)) s = s.slice(1);
  if (new TextEncoder().encode(s).length > MAX_ANSWER_BYTES) {
    return { canonical: "", problem: `longer than ${MAX_ANSWER_BYTES} bytes` };
  }
  if (!isCanonical(s)) return { canonical: "", problem: "characters outside a-z 0-9 . -" };
  return { canonical: s };
}

const KEY_ITEMS = [
  {
    type: "tuple[]",
    components: [
      { name: "kind", type: "uint8" },
      { name: "accept", type: "string[]" },
      { name: "value", type: "int256" },
      { name: "tolerance", type: "uint256" },
    ],
  },
] as const;

/** keccak256 of exact bytes. Used for every Walrus blob. */
export function contentHash(bytes: Uint8Array): Hex {
  return keccak256(bytes);
}

export function keyHash(key: KeyItem[]): Hex {
  return keccak256(encodeAbiParameters(KEY_ITEMS, [key]));
}

export interface Domain {
  chainId: number;
  contract: Address;
}

export function keySeal(d: Domain, roundId: bigint, section: number, setter: Address, keySalt: Hex, key: KeyItem[]): Hex {
  return keccak256(
    encodeAbiParameters(
      [
        { type: "uint256" },
        { type: "address" },
        { type: "uint256" },
        { type: "uint256" },
        { type: "address" },
        { type: "bytes32" },
        { type: "bytes32" },
      ],
      [BigInt(d.chainId), d.contract, roundId, BigInt(section), setter, keySalt, keyHash(key)],
    ),
  );
}

export function answersHash(answers: string[]): Hex {
  return keccak256(encodeAbiParameters([{ type: "string[]" }], [answers]));
}

export function commitment(
  d: Domain,
  roundId: bigint,
  entrant: Address,
  salt: Hex,
  answers: string[],
  transcriptHash: Hex,
): Hex {
  return keccak256(
    encodeAbiParameters(
      [
        { type: "uint256" },
        { type: "address" },
        { type: "uint256" },
        { type: "address" },
        { type: "bytes32" },
        { type: "bytes32" },
        { type: "bytes32" },
      ],
      [BigInt(d.chainId), d.contract, roundId, entrant, salt, answersHash(answers), transcriptHash],
    ),
  );
}

/** Why a key can't be opened on-chain, or null when it is well-formed. */
export function keyProblem(key: KeyItem[]): string | null {
  for (const [i, item] of key.entries()) {
    if (item.kind === KIND_EXACT) {
      if (item.accept.length < 1 || item.accept.length > MAX_ALTERNATIVES) return `item ${i}: 1 to 4 accepted answers`;
      if (item.value !== 0n || item.tolerance !== 0n) return `item ${i}: exact items carry no number`;
      for (const a of item.accept) {
        if (a.length === 0 || !isCanonical(a)) return `item ${i}: "${a}" is not canonical`;
      }
    } else if (item.kind === KIND_NUMERIC) {
      if (item.accept.length !== 0) return `item ${i}: numeric items carry no accepted strings`;
      if (item.tolerance < 0n || item.tolerance > MAX_NUMERIC) return `item ${i}: tolerance out of range`;
      if (item.value > MAX_NUMERIC || item.value < -MAX_NUMERIC) return `item ${i}: value out of range`;
    } else {
      return `item ${i}: unknown kind ${item.kind}`;
    }
  }
  return null;
}

/** Whether one canonical answer is correct under one rule. `null` is a question whose key was never opened. */
export function isCorrect(item: KeyItem | null, answer: string): boolean {
  if (!item || answer.length === 0) return false;
  if (item.kind === KIND_EXACT) return item.accept.includes(answer);
  if (item.kind === KIND_NUMERIC) {
    const v = parseNumber(answer);
    if (v === null) return false;
    const d = v - item.value;
    return (d < 0n ? -d : d) <= item.tolerance;
  }
  return false;
}

/** Score an answer sheet against every question's rule, sections in order. */
export function score(rules: (KeyItem | null)[], answers: string[]): number {
  if (rules.length !== answers.length) throw new Error("answer sheet length differs from the question count");
  let n = 0;
  for (let i = 0; i < rules.length; i++) if (isCorrect(rules[i]!, answers[i]!)) n++;
  return n;
}

export interface Settlement {
  /** address (lower-case) => amount owed */
  owed: Map<string, bigint>;
  bestScore: number;
  winners: string[];
}

export interface SettlementInput {
  sponsor: Address;
  prize: bigint;
  stake: bigint;
  bond: bigint;
  cancelled: boolean;
  sections: { setter: Address; isSealed: boolean; keyRevealed: boolean }[];
  entrants: { address: Address; revealed: boolean; score: number }[];
}

/** Who is owed what once a round is finalised or cancelled. Mirrors the contract's `_owed`. */
export function settle(r: SettlementInput): Settlement {
  const owed = new Map<string, bigint>();
  const add = (a: Address, v: bigint) => {
    if (v === 0n) return;
    const k = a.toLowerCase();
    owed.set(k, (owed.get(k) ?? 0n) + v);
  };
  const n = BigInt(r.entrants.length);
  const opened = r.sections.filter((s) => s.keyRevealed);
  const unopenedBonds = r.bond * BigInt(r.sections.length - opened.length);
  const revealed = r.entrants.filter((e) => e.revealed);

  if (r.cancelled || n === 0n) {
    add(r.sponsor, r.prize);
    for (const s of r.sections) if (s.isSealed) add(s.setter, r.bond);
    return { owed, bestScore: 0, winners: [] };
  }
  if (opened.length === 0) {
    const pool = r.prize + unopenedBonds;
    add(r.sponsor, pool % n);
    for (const e of r.entrants) add(e.address, r.stake + pool / n);
    return { owed, bestScore: 0, winners: [] };
  }
  for (const s of opened) add(s.setter, r.bond);
  if (revealed.length === 0) {
    add(r.sponsor, r.prize + unopenedBonds);
    for (const e of r.entrants) add(e.address, r.stake);
    return { owed, bestScore: 0, winners: [] };
  }
  const bestScore = Math.max(...revealed.map((e) => e.score));
  const winners = revealed.filter((e) => e.score === bestScore);
  const w = BigInt(winners.length);
  const pot = r.prize + r.stake * BigInt(r.entrants.length - revealed.length) + unopenedBonds;
  add(r.sponsor, pot % w);
  for (const e of revealed) add(e.address, r.stake + (e.score === bestScore ? pot / w : 0n));
  return { owed, bestScore, winners: winners.map((e) => e.address.toLowerCase()) };
}
