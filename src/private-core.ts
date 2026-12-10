// The committee's side of a private round (contracts/src/PrivateExam.sol): the openings it receives, how it checks
// them against what was sealed on Arc, how it scores, the digest it signs, and the payout rules.
// Key seals and answer commitments are the same functions as the public round's (src/core.ts), bound to
// PrivateExam's address through the Domain.

import { keccak256, encodeAbiParameters, toBytes, type Address, type Hex } from "viem";
import { keySeal, commitment, keyProblem, isCanonical, score, type Domain, type KeyItem } from "./core.js";
import { keyToJson, keyFromJson } from "./exam.js";
import { toBase64 } from "./pq.js";

export const RESULT_TAG: Hex = keccak256(toBytes("viva-private-result-1"));

/** What the committee signs: PrivateExam.resultDigest. */
export function resultDigest(d: Domain, roundId: bigint, scores: number[], keyOkBits: bigint, openedOkBits: bigint): Hex {
  const scoresHash = keccak256(encodeAbiParameters([{ type: "uint16[]" }], [scores]));
  return keccak256(
    encodeAbiParameters(
      [
        { type: "bytes32" },
        { type: "uint256" },
        { type: "address" },
        { type: "uint256" },
        { type: "bytes32" },
        { type: "uint256" },
        { type: "uint256" },
      ],
      [RESULT_TAG, BigInt(d.chainId), d.contract, roundId, scoresHash, keyOkBits, openedOkBits],
    ),
  );
}

// ── openings: plaintext JSON, carried inside a post-quantum envelope addressed to the committee ──

const KEY_OPENING = "viva-key-opening-1";
const ENTRY_OPENING = "viva-entry-opening-1";

export function keyOpening(roundId: bigint, section: number, keySalt: Hex, key: KeyItem[], reasons: string): Uint8Array {
  return toBytes(JSON.stringify({ v: KEY_OPENING, roundId: roundId.toString(), section, keySalt, key: keyToJson(key), reasons }));
}

export function entryOpening(roundId: bigint, entrant: Address, salt: Hex, answers: string[], transcript: Uint8Array): Uint8Array {
  return toBytes(
    JSON.stringify({ v: ENTRY_OPENING, roundId: roundId.toString(), entrant, salt, answers, transcript: toBase64(transcript) }),
  );
}

export type Checked<T> = ({ ok: true } & T) | { ok: false; problem: string };

function json(bytes: Uint8Array): Record<string, unknown> | null {
  try {
    const x: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    return typeof x === "object" && x !== null && !Array.isArray(x) ? (x as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const HEX32 = /^0x[0-9a-fA-F]{64}$/;

/** A setter's key opening is accepted only if it opens exactly the seal on Arc and is a well-formed key for the
 *  section's question count. */
export function checkKeyOpening(
  d: Domain,
  roundId: bigint,
  section: number,
  setter: Address,
  sealed: Hex,
  questionCount: number,
  bytes: Uint8Array,
): Checked<{ key: KeyItem[]; reasons: string }> {
  const o = json(bytes);
  if (!o || o.v !== KEY_OPENING) return { ok: false, problem: "not a key opening" };
  if (o.roundId !== roundId.toString() || o.section !== section) return { ok: false, problem: "for another round or section" };
  if (typeof o.keySalt !== "string" || !HEX32.test(o.keySalt) || !Array.isArray(o.key) || typeof o.reasons !== "string") {
    return { ok: false, problem: "malformed key opening" };
  }
  if (o.key.length !== questionCount) return { ok: false, problem: `${o.key.length} key items for ${questionCount} questions` };
  const wellFormed = (o.key as unknown[]).every((k) => {
    if (typeof k !== "object" || k === null) return false;
    const x = k as Record<string, unknown>;
    return (
      typeof x.kind === "number" &&
      Array.isArray(x.accept) &&
      x.accept.every((a) => typeof a === "string") &&
      typeof x.value === "string" &&
      /^-?\d{1,40}$/.test(x.value) &&
      typeof x.tolerance === "string" &&
      /^\d{1,40}$/.test(x.tolerance)
    );
  });
  if (!wellFormed) return { ok: false, problem: "malformed key item" };
  const key = keyFromJson(o.key as Parameters<typeof keyFromJson>[0]);
  if (key.length !== questionCount) return { ok: false, problem: `${key.length} key items for ${questionCount} questions` };
  const why = keyProblem(key);
  if (why) return { ok: false, problem: why };
  if (keySeal(d, roundId, section, setter, o.keySalt as Hex, key).toLowerCase() !== sealed.toLowerCase()) {
    return { ok: false, problem: "does not open the key seal on Arc" };
  }
  return { ok: true, key, reasons: o.reasons };
}

/** An entrant's opening is accepted only if it opens exactly their commitment on Arc, with one canonical answer
 *  per question. */
export function checkEntryOpening(
  d: Domain,
  roundId: bigint,
  entrant: Address,
  sealed: Hex,
  questionCount: number,
  bytes: Uint8Array,
): Checked<{ answers: string[]; transcript: Uint8Array }> {
  const o = json(bytes);
  if (!o || o.v !== ENTRY_OPENING) return { ok: false, problem: "not an entry opening" };
  if (o.roundId !== roundId.toString() || typeof o.entrant !== "string" || o.entrant.toLowerCase() !== entrant.toLowerCase()) {
    return { ok: false, problem: "for another round or entrant" };
  }
  if (typeof o.salt !== "string" || !HEX32.test(o.salt) || !Array.isArray(o.answers) || typeof o.transcript !== "string") {
    return { ok: false, problem: "malformed entry opening" };
  }
  const answers = o.answers as unknown[];
  if (answers.length !== questionCount) return { ok: false, problem: `${answers.length} answers for ${questionCount} questions` };
  if (!answers.every((a): a is string => typeof a === "string" && isCanonical(a))) return { ok: false, problem: "an answer is not canonical" };
  let transcript: Uint8Array;
  try {
    transcript = Uint8Array.from(atob(o.transcript), (c) => c.charCodeAt(0));
  } catch {
    return { ok: false, problem: "transcript is not base64" };
  }
  if (commitment(d, roundId, entrant, o.salt as Hex, answers, keccak256(transcript)).toLowerCase() !== sealed.toLowerCase()) {
    return { ok: false, problem: "does not open the commitment on Arc" };
  }
  return { ok: true, answers, transcript };
}

/** Score every accepted opening against the accepted keys. A section whose key was refused scores 0 for everyone. */
export function buildResult(
  sections: { count: number; key: KeyItem[] | null }[],
  entries: ({ answers: string[] } | null)[],
): { scores: number[]; keyOkBits: bigint; openedOkBits: bigint } {
  const rules = sections.flatMap((s) => (s.key ? s.key : Array<KeyItem | null>(s.count).fill(null)));
  let keyOkBits = 0n;
  sections.forEach((s, i) => {
    if (s.key) keyOkBits |= 1n << BigInt(i);
  });
  let openedOkBits = 0n;
  const scores = entries.map((e, i) => {
    if (!e) return 0;
    openedOkBits |= 1n << BigInt(i);
    return score(rules, e.answers);
  });
  return { scores, keyOkBits, openedOkBits };
}

// ── payouts: a mirror of PrivateExam._owed ──

export interface PrivateRoundState {
  sponsor: Address;
  setters: Address[];
  /** Which setters sealed (and so posted a bond). A finalised round has every section sealed; a cancelled one
   *  may not. Omitted means all sealed. */
  sealed?: boolean[];
  entrants: Address[]; // registration order
  prize: bigint;
  stake: bigint;
  bond: bigint;
  cancelled: boolean;
  finalized: boolean;
  scores: number[];
  keyOkBits: bigint;
  openedOkBits: bigint;
}

const bit = (bits: bigint, i: number) => ((bits >> BigInt(i)) & 1n) === 1n;
const popcount = (x: bigint) => x.toString(2).split("").filter((c) => c === "1").length;

/** Everything `account` is owed in the round, across every role, before any claim. */
export function privateOwed(s: PrivateRoundState, account: Address): bigint {
  const a = account.toLowerCase();
  const isSponsor = s.sponsor.toLowerCase() === a;
  const setterIdx = s.setters.findIndex((x) => x.toLowerCase() === a);
  const entrantIdx = s.entrants.findIndex((x) => x.toLowerCase() === a);
  let owed = 0n;
  if (s.cancelled) {
    if (isSponsor) owed += s.prize;
    if (setterIdx >= 0 && (s.sealed?.[setterIdx] ?? true)) owed += s.bond;
    if (entrantIdx >= 0) owed += s.stake;
    return owed;
  }
  if (!s.finalized) return 0n;
  const keysOk = popcount(s.keyOkBits);
  const forfeitedBonds = s.bond * BigInt(s.setters.length - keysOk);
  if (setterIdx >= 0 && bit(s.keyOkBits, setterIdx)) owed += s.bond;
  const opened = s.entrants.map((_, i) => i).filter((i) => bit(s.openedOkBits, i));
  if (opened.length === 0) {
    if (isSponsor) owed += s.prize + s.stake * BigInt(s.entrants.length) + forfeitedBonds;
    return owed;
  }
  const best = Math.max(...opened.map((i) => s.scores[i]!));
  const winners = BigInt(opened.filter((i) => s.scores[i] === best).length);
  const pot = s.prize + s.stake * BigInt(s.entrants.length - opened.length) + forfeitedBonds;
  if (isSponsor) owed += pot % winners;
  if (entrantIdx >= 0 && bit(s.openedOkBits, entrantIdx)) {
    owed += s.stake;
    if (s.scores[entrantIdx] === best) owed += pot / winners;
  }
  return owed;
}
