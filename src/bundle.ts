// A round bundle: everything public about one round, in one file. Made by `viva export`, checked by
// `viva verify`. Numbers that can exceed 2^53 are decimal strings. Pure: no network, no files.

import type { Address, Hex } from "viem";

export interface KeyJson {
  kind: number;
  accept: string[];
  value: string;
  tolerance: string;
}

export interface BundleSection {
  setter: Address;
  questionCount: number;
  keySeal: Hex;
  questionsHash: Hex;
  reasonsHash: Hex;
  questionsBlobId: string;
  bondClaimed: boolean;
  opened: null | { keySalt: Hex; key: KeyJson[]; reasonsBlobId: string };
}

export interface BundleEntry {
  entrant: Address;
  commitment: Hex;
  claimed: boolean;
  opened: null | { salt: Hex; answers: string[]; transcriptHash: Hex; transcriptBlobId: string; score: number };
}

export interface BundleEvent {
  name: string;
  block: number;
  logIndex: number;
  tx: Hex;
}

export interface Bundle {
  format: "viva-bundle-v1";
  chainId: number;
  contract: Address;
  roundId: string;
  createdBlock: number;
  /** Every chain fact in the bundle is as of this block, so claims made later don't change it. */
  asOfBlock: number;
  terms: {
    sponsor: Address;
    prize: string;
    stake: string;
    bond: string;
    setters: Address[];
    questionCounts: number[];
    assembleDeadline: string;
    commitDuration: number;
    keyDuration: number;
    revealDuration: number;
  };
  opened: null | { commitDeadline: string; keyDeadline: string; revealDeadline: string };
  cancelled: boolean;
  finalized: boolean;
  sponsorClaimed: boolean;
  result: { revealedSections: number; bestScore: number; winners: number; entrants: number; revealed: number };
  sections: BundleSection[];
  entries: BundleEntry[];
  /** Everyone the round owes, claimed or not, as of asOfBlock. Lower-case addresses, sorted. */
  payouts: { account: Address; amount: string; claimed: boolean }[];
  events: BundleEvent[];
  /** Saved copies of every stored file, by blob ID, base64. */
  blobs: Record<string, string>;
}

/** Everything in the bundle that the chain alone determines (the stored files are checked separately). */
export function chainPart(b: Bundle): Omit<Bundle, "blobs"> {
  const rest: Partial<Bundle> = { ...b };
  delete rest.blobs;
  return rest as Omit<Bundle, "blobs">;
}

// ── shape checking: refuse anything malformed before reading it ──

const isAddr = (v: unknown) => typeof v === "string" && /^0x[0-9a-fA-F]{40}$/.test(v);
const isH32 = (v: unknown) => typeof v === "string" && /^0x[0-9a-fA-F]{64}$/.test(v);
const isUint = (v: unknown) => typeof v === "string" && /^[0-9]{1,78}$/.test(v);
const isInt = (v: unknown) => typeof v === "string" && /^-?[0-9]{1,78}$/.test(v);
const isNum = (v: unknown) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
const isBool = (v: unknown) => typeof v === "boolean";
const isStr = (v: unknown, max = 256) => typeof v === "string" && v.length <= max;
const isArr = (v: unknown): v is unknown[] => Array.isArray(v);
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Returns the first problem with the bundle's shape, or null if it is well-formed. */
export function shapeProblem(x: unknown): string | null {
  if (!isObj(x)) return "not an object";
  if (x.format !== "viva-bundle-v1") return "format is not viva-bundle-v1";
  if (!isNum(x.chainId) || !isAddr(x.contract) || !isUint(x.roundId) || !isNum(x.createdBlock) || !isNum(x.asOfBlock)) return "chainId, contract, roundId, createdBlock or asOfBlock";
  const t = x.terms;
  if (!isObj(t) || !isAddr(t.sponsor) || !isUint(t.prize) || !isUint(t.stake) || !isUint(t.bond)) return "terms";
  if (!isArr(t.setters) || !t.setters.every(isAddr) || !isArr(t.questionCounts) || !t.questionCounts.every(isNum)) return "terms.setters";
  if (t.setters.length !== t.questionCounts.length) return "terms: setters and questionCounts differ in length";
  if (!isUint(t.assembleDeadline) || !isNum(t.commitDuration) || !isNum(t.keyDuration) || !isNum(t.revealDuration)) return "terms: deadlines";
  if (x.opened !== null && !(isObj(x.opened) && isUint(x.opened.commitDeadline) && isUint(x.opened.keyDeadline) && isUint(x.opened.revealDeadline))) return "opened";
  if (!isBool(x.cancelled) || !isBool(x.finalized) || !isBool(x.sponsorClaimed)) return "flags";
  const r = x.result;
  if (!isObj(r) || ![r.revealedSections, r.bestScore, r.winners, r.entrants, r.revealed].every(isNum)) return "result";
  if (!isArr(x.sections) || x.sections.length !== t.setters.length) return "sections";
  for (const [i, s] of x.sections.entries()) {
    if (!isObj(s) || !isAddr(s.setter) || !isNum(s.questionCount) || !isH32(s.keySeal) || !isH32(s.questionsHash) || !isH32(s.reasonsHash)) return `sections[${i}]`;
    if (!isStr(s.questionsBlobId, 128) || !isBool(s.bondClaimed)) return `sections[${i}]`;
    if (s.opened !== null) {
      const o = s.opened;
      if (!isObj(o) || !isH32(o.keySalt) || !isStr(o.reasonsBlobId, 128) || !isArr(o.key)) return `sections[${i}].opened`;
      for (const k of o.key) {
        if (!isObj(k) || !isNum(k.kind) || !isArr(k.accept) || !k.accept.every((a) => isStr(a, 64)) || !isInt(k.value) || !isUint(k.tolerance)) return `sections[${i}].opened.key`;
      }
    }
  }
  if (!isArr(x.entries)) return "entries";
  for (const [i, e] of x.entries.entries()) {
    if (!isObj(e) || !isAddr(e.entrant) || !isH32(e.commitment) || !isBool(e.claimed)) return `entries[${i}]`;
    if (e.opened !== null) {
      const o = e.opened;
      if (!isObj(o) || !isH32(o.salt) || !isArr(o.answers) || !o.answers.every((a) => isStr(a, 64)) || !isH32(o.transcriptHash) || !isStr(o.transcriptBlobId, 128) || !isNum(o.score)) {
        return `entries[${i}].opened`;
      }
    }
  }
  if (!isArr(x.payouts) || !x.payouts.every((c) => isObj(c) && isAddr(c.account) && isUint(c.amount) && isBool(c.claimed))) return "payouts";
  if (!isArr(x.events) || !x.events.every((e) => isObj(e) && isStr(e.name, 32) && isNum(e.block) && isNum(e.logIndex) && isH32(e.tx))) return "events";
  if (!isObj(x.blobs) || !Object.values(x.blobs).every((v) => typeof v === "string")) return "blobs";
  return null;
}

export function parseBundle(text: string): Bundle {
  const x = JSON.parse(text) as unknown;
  const problem = shapeProblem(x);
  if (problem) throw new Error(`not a valid bundle: ${problem}`);
  return x as Bundle;
}


/** Base64 to bytes and back, without Node's Buffer, so the verifier also runs in a browser. */
export function fromBase64(s: string): Uint8Array {
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}
export function toBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
