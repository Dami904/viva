// The actions of a private round (contracts/src/PrivateExam.sol), one function per role and step, with the chain
// and storage injected so each rule is tested offline.
//
// Same rule as the public round (src/round-ops.ts): a secret (ML-KEM seed, salt, key, answer sheet) is written to
// disk BEFORE the transaction that depends on it, and never replaced. Running a step again after any failure
// finishes it with the saved values.
//
// Who can read what:
//   questions        -> every registered entrant and every committee member
//   key openings     -> the committee only
//   entry openings   -> the committee only
// Every encryption key used comes from Arc and is checked against the hash Arc stored, so nobody can slip in a
// substitute key.

import { keccak256, toHex, type Address, type Hex } from "viem";
import type { BlobResult } from "./blob.js";
import { canonicalize, commitment, contentHash, keySeal, type Domain } from "./core.js";
import { buildSection, buildTranscript, keyFromJson, keyToJson, parseQuestions, type AuthoredSection, type PublicQuestion, type TranscriptItem } from "./exam.js";
import { log } from "./log.js";
import { isValidPublicKey, openAs, parseEnvelope, pqKeyPair, publicKeyHash, sealFor, type PqKeyPair } from "./pq.js";
import { buildResult, checkEntryOpening, checkKeyOpening, entryOpening, keyOpening, resultDigest } from "./private-core.js";
import { lamportVerify } from "./lamport.js";
import { markState, readState, writeOnce } from "./private-state.js";
import type { Solver } from "./round-ops.js";

export interface PrivateRoundView {
  sponsor: Address;
  stake: bigint;
  bond: bigint;
  cancelled: boolean;
  finalized: boolean;
  openDeadline: bigint;
  resultDeadline: bigint;
}

export interface PrivateSectionView {
  setter: Address;
  questionCount: number;
  isSealed: boolean;
  keyPosted: boolean;
  keySeal: Hex;
  questionsHash: Hex;
  questionsEnvelopeHash: Hex;
  questionsBlobId: string;
  keyEnvelopeHash: Hex;
  keyBlobId: string;
}

export interface PrivateEntrantView {
  index: number; // 1-based registration order; 0 = not registered
  openingPosted: boolean;
  publicKeyHash: Hex;
  commitment: Hex;
  openingEnvelopeHash: Hex;
  openingBlobId: string;
}

export type Signer = { address: Address };

export interface PrivateDeps<S extends Signer = Signer> {
  domain: Domain;
  /** Directory for this deployment's private round files. */
  home: string;
  /** The chain's clock (latest block time), never the local one. */
  now(): Promise<bigint>;
  getRound(roundId: bigint): Promise<PrivateRoundView>;
  getSections(roundId: bigint): Promise<PrivateSectionView[]>;
  getEntrant(roundId: bigint, who: Address): Promise<PrivateEntrantView>;
  /** Registered entrants, in registration order. */
  getEntrants(roundId: bigint): Promise<Address[]>;
  /** Public keys as announced in Registered events. Unchecked: the ops check them against getEntrant. */
  registeredKeys(roundId: bigint): Promise<Map<string, Uint8Array>>;
  /** The committee's ML-KEM key hashes stored on Arc, and the keys as announced in events (unchecked). */
  committeeKemHashes(roundId: bigint): Promise<Hex[]>;
  committeeKemKeys(roundId: bigint): Promise<Uint8Array[]>;
  ensureAllowance(who: S, amount: bigint): Promise<void>;
  send(who: S, functionName: string, args: readonly unknown[], meta?: Record<string, unknown>): Promise<{ transactionHash: Hex }>;
  upload(label: string, bytes: Uint8Array): Promise<{ blobId: string; hash: Hex }>;
  /** One classified read: an outage is `unavailable`, never `missing`. */
  fetchBlob(blobId: string): Promise<BlobResult>;
  randomBytes?(n: number): Uint8Array;
}

const ZERO = `0x${"0".repeat(64)}` as Hex;
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const dirOf = (d: { home: string }, roundId: bigint) => `${d.home}/private-${roundId}`;
const rand = (d: PrivateDeps<never>, n: number) => d.randomBytes?.(n) ?? crypto.getRandomValues(new Uint8Array(n));
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
const unb64 = (s: string) => new Uint8Array(Buffer.from(s, "base64"));
const utf8 = (s: string) => new TextEncoder().encode(s);
const envelopeBytes = (e: unknown) => utf8(JSON.stringify(e));

/** What every envelope in a round is bound to, so one can't be replayed as another. */
export function envelopeContext(d: { domain: Domain }, roundId: bigint, kind: "questions" | "key" | "opening", which: string | number): string {
  return `viva-pq-1/arc-${d.domain.chainId}/${d.domain.contract.toLowerCase()}/round-${roundId}/${kind}/${String(which).toLowerCase()}`;
}
export const committeeId = (i: number) => `committee-${i}`;

/** Blob problems that are the poster's fault (refuse the item) vs. an outage (stop: can't score yet). */
export class StorageUnavailableError extends Error {
  constructor(what: string, why: string) {
    super(`${what}: storage could not be reached (${why}). Nothing was decided; run this again later.`);
    this.name = "StorageUnavailableError";
  }
}

async function readEnvelopeBlob(d: PrivateDeps<never>, blobId: string, expected: Hex, what: string): Promise<{ bytes: Uint8Array } | { problem: string }> {
  const r = await d.fetchBlob(blobId);
  if (r.kind === "unavailable") throw new StorageUnavailableError(what, r.why);
  if (r.kind !== "ok") return { problem: `${what}: blob ${r.kind}` };
  if (keccak256(r.bytes) !== expected) return { problem: `${what}: stored bytes differ from the hash on Arc` };
  return { bytes: r.bytes };
}

// ── keys ──

interface Recipient {
  id: string;
  publicKey: Uint8Array;
}

/** The committee's ML-KEM keys, each checked against the hash on Arc. */
export async function committeeRecipients(d: PrivateDeps<never>, roundId: bigint): Promise<Recipient[]> {
  const [hashes, keys] = await Promise.all([d.committeeKemHashes(roundId), d.committeeKemKeys(roundId)]);
  if (hashes.length === 0 || keys.length !== hashes.length) throw new Error(`round ${roundId}: ${keys.length} committee keys announced for ${hashes.length} members`);
  return keys.map((k, i) => {
    if (!same(publicKeyHash(k), hashes[i]!)) throw new Error(`round ${roundId}: committee member ${i}'s announced key does not match the hash on Arc`);
    return { id: committeeId(i), publicKey: k };
  });
}

/**
 * Every registered entrant's ML-KEM key, each checked against the hash on Arc. A key that matches its hash but is
 * not a usable ML-KEM key (a registrant can submit any 1184 bytes) is left out, so one bad registration can't stop
 * a section from being sealed; that registrant alone can't read the questions. They are listed in `excluded`.
 */
export async function entrantRecipients(d: PrivateDeps<never>, roundId: bigint): Promise<Recipient[] & { excluded?: Address[] }> {
  const [who, keys] = await Promise.all([d.getEntrants(roundId), d.registeredKeys(roundId)]);
  const out: Recipient[] & { excluded?: Address[] } = [];
  const excluded: Address[] = [];
  for (const a of who) {
    const k = keys.get(a.toLowerCase());
    const e = await d.getEntrant(roundId, a);
    if (!k || !same(publicKeyHash(k), e.publicKeyHash)) throw new Error(`round ${roundId}: ${a}'s announced key does not match the hash on Arc`);
    if (!isValidPublicKey(k)) {
      log("warn", "registrant's key is not a usable ML-KEM key; they can't be sent the questions", { roundId: roundId.toString(), entrant: a });
      excluded.push(a);
      continue;
    }
    out.push({ id: a.toLowerCase(), publicKey: k });
  }
  out.excluded = excluded;
  return out;
}

// ── entrant: register ──

interface KemState {
  seed: string; // base64, 64 bytes
  owner: Address;
}
const kemFile = (who: Address) => `kem-${who.toLowerCase()}.json`;

function entrantKem(d: PrivateDeps<never>, roundId: bigint, who: Address) {
  const s = readState<KemState>(dirOf(d, roundId), kemFile(who));
  if (!s) throw new Error(`no ML-KEM key saved for ${who} in round ${roundId}. Only the key made at registration can read the questions.`);
  return pqKeyPair(unb64(s.seed));
}

/** Make an ML-KEM key (saved first), then register it with the stake. Safe to run again. */
export async function register<S extends Signer>(d: PrivateDeps<S>, entrant: S, roundId: bigint, suiAddress = ""): Promise<{ tx: Hex | null; publicKeyHash: Hex }> {
  const dir = dirOf(d, roundId);
  if (!readState<KemState>(dir, kemFile(entrant.address))) {
    writeOnce(dir, kemFile(entrant.address), { seed: b64(rand(d as PrivateDeps<never>, 64)), owner: entrant.address });
  }
  const { publicKey } = entrantKem(d as PrivateDeps<never>, roundId, entrant.address);
  const pkHash = publicKeyHash(publicKey);
  const e = await d.getEntrant(roundId, entrant.address);
  if (e.index !== 0) {
    if (!same(e.publicKeyHash, pkHash)) throw new Error(`${entrant.address} is registered with a different key than the one saved here`);
    return { tx: null, publicKeyHash: pkHash };
  }
  await d.ensureAllowance(entrant, (await d.getRound(roundId)).stake);
  const r = await d.send(entrant, "register", [roundId, toHex(publicKey), suiAddress], { roundId: roundId.toString() });
  return { tx: r.transactionHash, publicKeyHash: pkHash };
}

// ── setter: seal ──

interface PSectionState {
  status: "prepared" | "sent";
  section: number;
  setter: Address;
  salt: Hex;
  key: ReturnType<typeof keyToJson>;
  reasons: string; // base64
  questionsHash: Hex;
  envelopeHash: Hex;
  blobId: string;
}
const sectionFile = (i: number) => `section-${i}.json`;

async function sectionOf(d: PrivateDeps<never>, roundId: bigint, setter: Address) {
  const sections = await d.getSections(roundId);
  const index = sections.findIndex((s) => same(s.setter, setter));
  if (index < 0) throw new Error(`${setter} is not on the panel of round ${roundId}`);
  return { index, section: sections[index]! };
}

/** Encrypt the questions to every entrant and the committee, store them, seal the key and post the bond. */
export async function sealSection<S extends Signer>(
  d: PrivateDeps<S>,
  setter: S,
  roundId: bigint,
  authored: AuthoredSection,
): Promise<{ section: number; tx: Hex | null; blobId: string; recipients: number }> {
  const dn = d as PrivateDeps<never>;
  const { index, section } = await sectionOf(dn, roundId, setter.address);
  const built = buildSection(authored);
  if (built.key.length !== section.questionCount) throw new Error(`this section must have ${section.questionCount} questions; the file has ${built.key.length}`);
  const dir = dirOf(d, roundId);
  let state = readState<PSectionState>(dir, sectionFile(index));
  let recipients = 0;
  if (state) {
    if (state.questionsHash !== contentHash(built.questions) || JSON.stringify(state.key) !== JSON.stringify(keyToJson(built.key))) {
      throw new Error(`${sectionFile(index)} was prepared for different questions or a different key. Use the exam file you first sealed with.`);
    }
  } else {
    if (section.isSealed) throw new Error(`section ${index} of round ${roundId} is already sealed, and there is no saved state for it here`);
    const to = [...(await entrantRecipients(dn, roundId)), ...(await committeeRecipients(dn, roundId))];
    if (to.length > 256) throw new Error(`too many recipients (${to.length})`);
    recipients = to.length;
    const env = envelopeBytes(sealFor(built.questions, to, envelopeContext(d, roundId, "questions", index)));
    const { blobId, hash } = await d.upload(`p${roundId}-s${index}-questions`, env);
    if (hash !== keccak256(env)) throw new Error("storage returned a hash for different bytes");
    state = {
      status: "prepared",
      section: index,
      setter: setter.address,
      salt: toHex(rand(dn, 32)),
      key: keyToJson(built.key),
      reasons: b64(built.reasons),
      questionsHash: contentHash(built.questions),
      envelopeHash: hash,
      blobId,
    };
    writeOnce(dir, sectionFile(index), state); // before sealing: lose this salt and the key can never be opened
  }
  const seal = keySeal(d.domain, roundId, index, setter.address, state.salt, keyFromJson(state.key));
  if (section.isSealed) {
    if (!same(section.keySeal, seal)) throw new Error(`section ${index} is sealed on-chain with a different seal than the one saved here`);
    if (state.status !== "sent") markState(dir, sectionFile(index), { status: "sent" });
    return { section: index, tx: null, blobId: state.blobId, recipients };
  }
  await d.ensureAllowance(setter, (await d.getRound(roundId)).bond);
  const r = await d.send(setter, "sealSection", [roundId, BigInt(index), seal, state.questionsHash, state.envelopeHash, state.blobId], {
    roundId: roundId.toString(),
    section: index,
  });
  markState(dir, sectionFile(index), { status: "sent" });
  return { section: index, tx: r.transactionHash, blobId: state.blobId, recipients };
}

// ── reading the questions (entrants and committee) ──

/** Decrypt every section's questions as `id`, checking each against the plaintext hash the setter sealed. */
export async function readQuestions(d: PrivateDeps<never>, roundId: bigint, id: string, secretKey: Uint8Array): Promise<PublicQuestion[]> {
  const out: PublicQuestion[] = [];
  for (const [i, s] of (await d.getSections(roundId)).entries()) {
    if (!s.isSealed) throw new Error(`section ${i} is not sealed yet`);
    const got = await readEnvelopeBlob(d, s.questionsBlobId, s.questionsEnvelopeHash, `questions for section ${i}`);
    if ("problem" in got) throw new Error(got.problem);
    const pt = openAs(parseEnvelope(new TextDecoder().decode(got.bytes)), id, secretKey, envelopeContext(d, roundId, "questions", i));
    if (contentHash(pt) !== s.questionsHash) {
      log("error", "decrypted questions differ from what the setter sealed", { roundId: roundId.toString(), section: i, id });
      throw new Error(`section ${i}: the questions you decrypted are not the ones the setter sealed. Report this; it is the setter's fault.`);
    }
    out.push(...parseQuestions(pt, s.questionCount).questions);
  }
  return out;
}

// ── entrant: commit and open ──

interface PEntryState {
  status: "prepared" | "sent";
  entrant: Address;
  salt: Hex;
  answers: string[];
  transcript: string; // base64
  transcriptHash: Hex;
  problems: string[];
}
const entryFile = (who: Address) => `entry-${who.toLowerCase()}.json`;

/** Decrypt the questions, solve, save the sheet, then commit. Nothing about the answers goes on-chain. */
export async function enter<S extends Signer>(d: PrivateDeps<S>, entrant: S, roundId: bigint, solver: Solver): Promise<{ tx: Hex | null; answers: string[]; problems: string[] }> {
  const dn = d as PrivateDeps<never>;
  const dir = dirOf(d, roundId);
  let state = readState<PEntryState>(dir, entryFile(entrant.address));
  if (!state) {
    const questions = await readQuestions(dn, roundId, entrant.address.toLowerCase(), entrantKem(dn, roundId, entrant.address).secretKey);
    const solved = await solver.solve(questions);
    const raw = Array.isArray(solved) ? solved : solved.answers;
    const notes = Array.isArray(solved) ? [] : solved.notes;
    if (raw.length !== questions.length) throw new Error(`the solver gave ${raw.length} answers for ${questions.length} questions`);
    const problems: string[] = [];
    const items: TranscriptItem[] = questions.map((q, i) => {
      const c = canonicalize(raw[i]!);
      if (c.problem) problems.push(`question ${i + 1}: ${c.problem}`);
      if (notes[i]) problems.push(`question ${i + 1}: ${notes[i]}`);
      return { prompt: q.prompt, rawOutput: raw[i]!, canonical: c.canonical, ...(notes[i] ? { note: notes[i] } : {}) };
    });
    const transcript = buildTranscript(solver.model, items);
    state = {
      status: "prepared",
      entrant: entrant.address,
      salt: toHex(rand(dn, 32)),
      answers: items.map((x) => x.canonical),
      transcript: b64(transcript),
      transcriptHash: keccak256(transcript),
      problems,
    };
    writeOnce(dir, entryFile(entrant.address), state); // before committing: lose this and the entry can never be opened
  }
  const c = commitment(d.domain, roundId, entrant.address, state.salt, state.answers, state.transcriptHash);
  const onChain = (await d.getEntrant(roundId, entrant.address)).commitment;
  if (onChain !== ZERO) {
    if (!same(onChain, c)) throw new Error(`${entrant.address} already committed to something other than the entry saved here`);
    if (state.status !== "sent") markState(dir, entryFile(entrant.address), { status: "sent" });
    return { tx: null, answers: state.answers, problems: state.problems };
  }
  const r = await d.send(entrant, "commit", [roundId, c], { roundId: roundId.toString() });
  markState(dir, entryFile(entrant.address), { status: "sent" });
  return { tx: r.transactionHash, answers: state.answers, problems: state.problems };
}

/** After the commit deadline: send the opening to the committee alone, and point Arc at it. */
export async function postOpening<S extends Signer>(d: PrivateDeps<S>, entrant: S, roundId: bigint): Promise<{ tx: Hex | null; blobId: string }> {
  const dn = d as PrivateDeps<never>;
  const e = await d.getEntrant(roundId, entrant.address);
  if (e.openingPosted) return { tx: null, blobId: e.openingBlobId };
  const state = readState<PEntryState>(dirOf(d, roundId), entryFile(entrant.address));
  if (!state) throw new Error(`no saved entry for ${entrant.address} in round ${roundId}`);
  const transcript = unb64(state.transcript);
  if (!same(commitment(d.domain, roundId, entrant.address, state.salt, state.answers, keccak256(transcript)), e.commitment)) {
    throw new Error("the saved entry does not match the commitment on Arc");
  }
  const opening = entryOpening(roundId, entrant.address, state.salt, state.answers, transcript);
  const env = envelopeBytes(sealFor(opening, await committeeRecipients(dn, roundId), envelopeContext(d, roundId, "opening", entrant.address)));
  const { blobId, hash } = await d.upload(`p${roundId}-opening-${entrant.address.toLowerCase()}`, env);
  const r = await d.send(entrant, "postOpening", [roundId, hash, blobId], { roundId: roundId.toString() });
  return { tx: r.transactionHash, blobId };
}

// ── setter: post the key ──

/** After the commit deadline: send the key opening (salt, key, reasons) to the committee alone. */
export async function postKey<S extends Signer>(d: PrivateDeps<S>, setter: S, roundId: bigint): Promise<{ section: number; tx: Hex | null; blobId: string }> {
  const dn = d as PrivateDeps<never>;
  const { index, section } = await sectionOf(dn, roundId, setter.address);
  if (section.keyPosted) return { section: index, tx: null, blobId: section.keyBlobId };
  const state = readState<PSectionState>(dirOf(d, roundId), sectionFile(index));
  if (!state) throw new Error(`no saved key for section ${index} of round ${roundId}. Without its salt the key can't be opened.`);
  const key = keyFromJson(state.key);
  if (!same(keySeal(d.domain, roundId, index, setter.address, state.salt, key), section.keySeal)) {
    throw new Error(`the saved key for section ${index} does not match what was sealed on-chain`);
  }
  const opening = keyOpening(roundId, index, state.salt, key, new TextDecoder().decode(unb64(state.reasons)));
  const env = envelopeBytes(sealFor(opening, await committeeRecipients(dn, roundId), envelopeContext(d, roundId, "key", index)));
  const { blobId, hash } = await d.upload(`p${roundId}-s${index}-key`, env);
  const r = await d.send(setter, "postKey", [roundId, BigInt(index), hash, blobId], { roundId: roundId.toString(), section: index });
  return { section: index, tx: r.transactionHash, blobId };
}

// ── committee: score ──

export interface ScoredRound {
  roundId: string;
  scores: number[];
  keyOkBits: string;
  openedOkBits: string;
  digest: Hex;
  /** Why each refused item was refused, for the record. */
  refused: string[];
}

/**
 * Decrypt every posted key and opening as committee member `member`, check each against what was sealed on Arc,
 * and score. Deterministic: every honest member gets the same result and so signs the same digest. An item that
 * is missing, malformed or doesn't open its seal is refused (scores 0 / bond forfeited). An outage throws
 * StorageUnavailableError: nothing is decided on a read that didn't happen.
 */
export async function scoreRound(d: PrivateDeps<never>, roundId: bigint, member: number, kem: PqKeyPair): Promise<ScoredRound> {
  // A member signs whatever this returns, once, ever. So it must only run when the result is final on Arc's
  // terms: every opening window closed, no result yet, not cancelled. Otherwise the key is burned on a partial result.
  const round = await d.getRound(roundId);
  if (round.cancelled) throw new Error(`round ${roundId} was cancelled; there is nothing to score`);
  if (round.finalized) throw new Error(`round ${roundId} already has a result`);
  const now = await d.now();
  if (now < round.openDeadline || now >= round.resultDeadline) {
    throw new Error(`round ${roundId} is not in its result window (chain time ${now}; window ${round.openDeadline} to ${round.resultDeadline}). Nothing was scored or signed.`);
  }
  const kemHashes = await d.committeeKemHashes(roundId);
  if (!kemHashes[member] || !same(publicKeyHash(kem.publicKey), kemHashes[member])) {
    throw new Error(`your encryption key is not the one Arc holds for member ${member}; check the card you gave the sponsor. Nothing was signed.`);
  }
  const kemSecretKey = kem.secretKey;
  const id = committeeId(member);
  const refused: string[] = [];
  const sections = await d.getSections(roundId);
  const keys = [];
  for (const [i, s] of sections.entries()) {
    if (!s.keyPosted) {
      refused.push(`section ${i}: no key posted`);
      keys.push({ count: s.questionCount, key: null });
      continue;
    }
    const got = await readEnvelopeBlob(d, s.keyBlobId, s.keyEnvelopeHash, `key for section ${i}`);
    const opened = "problem" in got ? got : openSafely(got.bytes, id, kemSecretKey, envelopeContext(d, roundId, "key", i));
    if ("problem" in opened) {
      refused.push(opened.problem.startsWith("key") ? opened.problem : `section ${i}: ${opened.problem}`);
      keys.push({ count: s.questionCount, key: null });
      continue;
    }
    const k = checkKeyOpening(d.domain, roundId, i, s.setter, s.keySeal, s.questionCount, opened.bytes);
    if (!k.ok) refused.push(`section ${i}: ${k.problem}`);
    keys.push({ count: s.questionCount, key: k.ok ? k.key : null });
  }
  const total = sections.reduce((n, s) => n + s.questionCount, 0);
  const entries = [];
  for (const a of await d.getEntrants(roundId)) {
    const e = await d.getEntrant(roundId, a);
    if (!e.openingPosted) {
      entries.push(null);
      continue;
    }
    const got = await readEnvelopeBlob(d, e.openingBlobId, e.openingEnvelopeHash, `opening of ${a}`);
    const opened = "problem" in got ? got : openSafely(got.bytes, id, kemSecretKey, envelopeContext(d, roundId, "opening", a));
    if ("problem" in opened) {
      refused.push(`${a}: ${opened.problem}`);
      entries.push(null);
      continue;
    }
    const x = checkEntryOpening(d.domain, roundId, a, e.commitment, total, opened.bytes);
    if (!x.ok) refused.push(`${a}: ${x.problem}`);
    entries.push(x.ok ? { answers: x.answers } : null);
  }
  const r = buildResult(keys, entries);
  return {
    roundId: roundId.toString(),
    scores: r.scores,
    keyOkBits: r.keyOkBits.toString(),
    openedOkBits: r.openedOkBits.toString(),
    digest: resultDigest(d.domain, roundId, r.scores, r.keyOkBits, r.openedOkBits),
    refused,
  };
}

function openSafely(bytes: Uint8Array, id: string, sk: Uint8Array, context: string): { bytes: Uint8Array } | { problem: string } {
  try {
    return { bytes: openAs(parseEnvelope(new TextDecoder().decode(bytes)), id, sk, context) };
  } catch (e) {
    return { problem: `could not be opened by the committee (${(e as Error).message})` };
  }
}

// ── sponsor: create, and anyone: submit the result, cancel, claim ──

export interface CommitteeMember {
  /** Lamport key commitment for this round (src/committee.ts newCommitteeKey). */
  commitment: Hex;
  /** ML-KEM-768 public key everyone encrypts the committee's copies to. */
  kemPublicKey: Uint8Array;
}

export interface CreatePrivateParams {
  prize: bigint;
  stake: bigint;
  bond: bigint;
  setters: Address[];
  questionCounts: number[];
  committee: CommitteeMember[];
  /** How many members must sign; at least a strict majority. Defaults to the smallest majority. */
  threshold?: number;
  /** Seconds from now for registration to close, then each later phase's length. */
  registerSeconds: number;
  sealSeconds: number;
  commitSeconds: number;
  openSeconds: number;
  resultSeconds: number;
}

export interface CreateDeps<S extends Signer> {
  now(): Promise<bigint>;
  ensureAllowance(who: S, amount: bigint): Promise<void>;
  send(who: S, functionName: string, args: readonly unknown[], meta?: Record<string, unknown>): Promise<{ transactionHash: Hex; roundId?: bigint }>;
}

/** The arguments createRound is called with, checked here first so a mistake costs no gas. */
export function createArgs(p: CreatePrivateParams, now: bigint): readonly unknown[] {
  const k = p.committee.length;
  const threshold = p.threshold ?? Math.floor(k / 2) + 1;
  if (k === 0) throw new Error("a private round needs a committee");
  if (2 * threshold <= k || threshold > k) throw new Error(`threshold ${threshold} of ${k} is not a strict majority`);
  for (const [i, m] of p.committee.entries()) {
    if (!isValidPublicKey(m.kemPublicKey)) throw new Error(`committee member ${i}'s encryption key is not an ML-KEM-768 public key`);
  }
  if (new Set(p.committee.map((m) => m.commitment.toLowerCase())).size !== k) throw new Error("two committee members share a signing key");
  const lengths = [p.registerSeconds, p.sealSeconds, p.commitSeconds, p.openSeconds, p.resultSeconds];
  if (lengths.some((s) => !Number.isInteger(s) || s <= 0)) throw new Error("every phase needs a positive whole number of seconds");
  const deadlines: bigint[] = [];
  let t = now;
  for (const s of lengths) deadlines.push((t += BigInt(s)));
  return [
    p.prize,
    p.stake,
    p.bond,
    p.setters,
    p.questionCounts,
    p.committee.map((m) => m.commitment),
    p.committee.map((m) => toHex(m.kemPublicKey)),
    threshold,
    deadlines,
  ];
}

export async function createRound<S extends Signer>(d: CreateDeps<S>, sponsor: S, p: CreatePrivateParams): Promise<{ tx: Hex; roundId?: bigint }> {
  const args = createArgs(p, await d.now());
  await d.ensureAllowance(sponsor, p.prize);
  const r = await d.send(sponsor, "createRound", args, { prize: p.prize.toString(), committee: p.committee.length });
  return { tx: r.transactionHash, ...(r.roundId !== undefined ? { roundId: r.roundId } : {}) };
}

/** One member's signature on a result, as a member hands it to whoever submits. */
export interface MemberSignature {
  roundId: string;
  member: number;
  digest: Hex;
  revealed: Hex[];
  other: Hex[];
}

/**
 * Submit a result with at least `threshold` members' signatures. Every signature is checked here against the
 * member's commitment on Arc and the digest of exactly this result, so a bad bundle is caught before it costs gas.
 */
export async function submitResult<S extends Signer>(
  d: PrivateDeps<S> & { getCommittee(roundId: bigint): Promise<Hex[]>; threshold(roundId: bigint): Promise<number> },
  by: S,
  roundId: bigint,
  result: ScoredRound,
  sigs: MemberSignature[],
): Promise<{ tx: Hex }> {
  const digest = resultDigest(d.domain, roundId, result.scores, BigInt(result.keyOkBits), BigInt(result.openedOkBits));
  if (!same(digest, result.digest)) throw new Error("the result's digest does not match its own scores and bits");
  const [committee, threshold] = await Promise.all([d.getCommittee(roundId), d.threshold(roundId)]);
  const seen = new Set<number>();
  const good: MemberSignature[] = [];
  for (const s of sigs) {
    if (s.roundId !== roundId.toString() || !same(s.digest, digest)) throw new Error(`member ${s.member}'s signature is for a different result`);
    if (!Number.isInteger(s.member) || s.member < 0 || s.member >= committee.length) throw new Error(`no committee member ${s.member}`);
    if (seen.has(s.member)) throw new Error(`member ${s.member} signed twice`);
    if (!lamportVerify(committee[s.member]!, digest, { revealed: s.revealed, other: s.other })) {
      throw new Error(`member ${s.member}'s signature does not verify against their key on Arc`);
    }
    seen.add(s.member);
    good.push(s);
  }
  if (good.length < threshold) throw new Error(`${good.length} valid signatures; this round needs ${threshold}`);
  good.sort((a, b) => a.member - b.member);
  const r = await d.send(
    by,
    "submitResult",
    [roundId, result.scores, BigInt(result.keyOkBits), BigInt(result.openedOkBits), good.map((s) => s.member), good.map((s) => s.revealed), good.map((s) => s.other)],
    { roundId: roundId.toString(), signers: good.map((s) => s.member) },
  );
  return { tx: r.transactionHash };
}
