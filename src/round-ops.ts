// The actions of a round, one function per role and step, with the chain and storage injected so each rule is
// tested offline. src/round.ts wires in the real ones.
//
// The rule that matters most: a salt, a key or an answer sheet is written to disk BEFORE the transaction that
// commits to it, and it is never replaced. If anything fails before that transaction lands, running the same
// command again picks up the saved values and finishes the job; it never makes a new salt.

import { ENTRANT_GAS_RESERVE } from "./gas.js";
import { parseEventLogs, toHex, type Address, type Hex, type Log } from "viem";
import { abi } from "./abi.js";
import { canonicalize, commitment, contentHash, keySeal, type Domain, type KeyItem } from "./core.js";
import { buildSection, buildTranscript, keyFromJson, keyToJson, parseQuestions, type AuthoredSection, type PublicQuestion, type TranscriptItem } from "./exam.js";
import { errorInfo, log } from "./log.js";
import { phaseOf, type Phase } from "./phase.js";
import { markState, readState, writeOnce } from "./private-state.js";

export interface RoundView {
  sponsor: Address;
  sectionCount: number;
  sealedSections: number;
  revealedSections: number;
  questionCount: number;
  bestScore: number;
  cancelled: boolean;
  finalized: boolean;
  sponsorClaimed: boolean;
  entrants: number;
  revealed: number;
  winners: number;
  assembleDeadline: bigint;
  commitDuration: number;
  keyDuration: number;
  revealDuration: number;
  commitDeadline: bigint;
  keyDeadline: bigint;
  revealDeadline: bigint;
  prize: bigint;
  stake: bigint;
  bond: bigint;
}

export interface SectionView {
  setter: Address;
  questionCount: number;
  offset: number;
  isSealed: boolean;
  keyRevealed: boolean;
  bondClaimed: boolean;
  keySeal: Hex;
  questionsHash: Hex;
  reasonsHash: Hex;
  questionsBlobId: string;
  reasonsBlobId: string;
}

export interface EntryView {
  commitment: Hex;
  transcriptHash: Hex;
  score: number;
  revealed: boolean;
  claimed: boolean;
  transcriptBlobId: string;
}

export type Signer = { address: Address };

export interface RoundDeps<S extends Signer = Signer> {
  domain: Domain;
  /** Directory for this deployment's private round files. */
  home: string;
  now(): Promise<bigint>;
  getRound(roundId: bigint): Promise<RoundView>;
  getSections(roundId: bigint): Promise<SectionView[]>;
  getEntry(roundId: bigint, who: Address): Promise<EntryView>;
  claimable(roundId: bigint, who: Address): Promise<bigint>;
  ensureAllowance(who: S, amount: bigint): Promise<void>;
  send(who: S, functionName: string, args: readonly unknown[], meta?: Record<string, unknown>): Promise<{ transactionHash: Hex; logs: Log[] }>;
  upload(label: string, bytes: Uint8Array): Promise<{ blobId: string; hash: Hex }>;
  fetchVerified(blobId: string, expected: Hex, what: string): Promise<Uint8Array>;
  randomSalt?(): Hex;
  /** USDC held by an address (6 decimals). When given, enter checks it covers the stake plus gas before sending. */
  balance?(who: Address): Promise<bigint>;
}

/**
 * A solver answers every question, in order, in its own words. It may add a note per question (why an answer is
 * blank, say), which goes into the transcript next to that answer.
 */
export type Solver = { model: string; solve(questions: PublicQuestion[]): Promise<string[] | { answers: string[]; notes: string[] }> };

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const ZERO = `0x${"0".repeat(64)}` as Hex;
const newSalt = (d: RoundDeps<never>): Hex => d.randomSalt?.() ?? toHex(crypto.getRandomValues(new Uint8Array(32)));
const roundDir = (d: { home: string }, roundId: bigint) => `${d.home}/${roundId}`;
const usdcText = (v: bigint) => {
  const frac = (v % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return frac ? `${v / 1_000_000n}.${frac}` : `${v / 1_000_000n}`;
};
const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
const unb64 = (s: string) => new Uint8Array(Buffer.from(s, "base64"));

// ── sponsor ──

export interface CreateParams {
  prize: bigint;
  stake: bigint;
  bond: bigint;
  setters: Address[];
  questionCounts: number[];
  assembleSeconds: number;
  commitSeconds: number;
  keySeconds: number;
  revealSeconds: number;
}

export async function createRound<S extends Signer>(d: RoundDeps<S>, sponsor: S, p: CreateParams): Promise<{ roundId: bigint; tx: Hex }> {
  await d.ensureAllowance(sponsor, p.prize);
  const assembleDeadline = (await d.now()) + BigInt(p.assembleSeconds);
  const meta = { prize: p.prize.toString(), stake: p.stake.toString(), bond: p.bond.toString(), setters: p.setters };
  const receipt = await d.send(
    sponsor,
    "createRound",
    [p.prize, p.stake, p.bond, p.setters, p.questionCounts, assembleDeadline, p.commitSeconds, p.keySeconds, p.revealSeconds],
    meta,
  );
  return { roundId: roundIdFromLogs(receipt.logs, receipt.transactionHash), tx: receipt.transactionHash };
}

/** The round ID from a createRound receipt's logs (also used to recover it after a reconcile). */
export function roundIdFromLogs(logs: Log[], tx: Hex): bigint {
  const [created] = parseEventLogs({ abi, logs, eventName: "RoundCreated" });
  if (!created) throw new Error(`transaction ${tx} emitted no RoundCreated event`);
  return (created.args as { roundId: bigint }).roundId;
}

// ── setter ──

interface SectionState {
  status: "prepared" | "sent";
  section: number;
  setter: Address;
  salt: Hex;
  key: ReturnType<typeof keyToJson>;
  questionsHash: Hex;
  reasonsHash: Hex;
  questionsBlobId: string;
  reasons: string;
  commitTx?: Hex;
}

async function sectionOf(d: RoundDeps<never>, roundId: bigint, setter: Address): Promise<{ index: number; section: SectionView }> {
  const sections = await d.getSections(roundId);
  const index = sections.findIndex((s) => same(s.setter, setter));
  if (index < 0) throw new Error(`${setter} is not on the panel of round ${roundId}`);
  return { index, section: sections[index]! };
}

/**
 * Upload the questions, seal the key and post the bond. Safe to run again after any failure: the saved salt is
 * reused, and if the seal already landed it only records that.
 */
export async function sealSection<S extends Signer>(
  d: RoundDeps<S>,
  setter: S,
  roundId: bigint,
  authored: AuthoredSection,
): Promise<{ section: number; tx: Hex | null; questionsBlobId: string; resumed: boolean }> {
  const { index, section } = await sectionOf(d as RoundDeps<never>, roundId, setter.address);
  const built = buildSection(authored);
  if (built.key.length !== section.questionCount) throw new Error(`this section must have ${section.questionCount} questions; the file has ${built.key.length}`);
  const dir = roundDir(d, roundId);
  const file = `section-${index}.json`;
  let state = readState<SectionState>(dir, file);
  const resumed = state !== null;

  if (state) {
    // Resuming: the content must be exactly what was prepared, or the saved salt belongs to something else.
    if (state.questionsHash !== contentHash(built.questions) || JSON.stringify(state.key) !== JSON.stringify(keyToJson(built.key))) {
      log("error", "resume refused: content differs from what was prepared", { roundId, section: index });
      throw new Error(`${file} was prepared for different questions or a different key. Use the exam file you first sealed with.`);
    }
  } else {
    if (section.isSealed) throw new Error(`section ${index} of round ${roundId} is already sealed, and there is no saved state for it here`);
    const { blobId, hash } = await d.upload(`r${roundId}-s${index}-questions`, built.questions);
    state = {
      status: "prepared",
      section: index,
      setter: setter.address,
      salt: newSalt(d as RoundDeps<never>),
      key: keyToJson(built.key),
      questionsHash: hash,
      reasonsHash: contentHash(built.reasons),
      questionsBlobId: blobId,
      reasons: b64(built.reasons),
    };
    writeOnce(dir, file, state); // before sealing: lose this salt and the key can never be opened
  }

  const seal = keySeal(d.domain, roundId, index, setter.address, state.salt, keyFromJson(state.key));
  if (section.isSealed) {
    if (section.keySeal !== seal) {
      log("error", "on-chain seal differs from the saved one", { roundId, section: index });
      throw new Error(`section ${index} is sealed on-chain with a different seal than the one saved here`);
    }
    if (state.status !== "sent") markState(dir, file, { status: "sent" });
    return { section: index, tx: null, questionsBlobId: state.questionsBlobId, resumed };
  }
  await d.ensureAllowance(setter, (await d.getRound(roundId)).bond);
  const receipt = await d.send(setter, "sealSection", [roundId, BigInt(index), seal, state.questionsHash, state.questionsBlobId, state.reasonsHash], {
    roundId: roundId.toString(),
    section: index,
  });
  markState(dir, file, { status: "sent", commitTx: receipt.transactionHash });
  return { section: index, tx: receipt.transactionHash, questionsBlobId: state.questionsBlobId, resumed };
}

/** Publish the reasons and open the key. Checks the saved key and reasons against the chain before anything else. */
export async function openKey<S extends Signer>(d: RoundDeps<S>, setter: S, roundId: bigint): Promise<{ section: number; tx: Hex | null; reasonsBlobId: string }> {
  const { index, section } = await sectionOf(d as RoundDeps<never>, roundId, setter.address);
  if (section.keyRevealed) return { section: index, tx: null, reasonsBlobId: section.reasonsBlobId };
  const state = readState<SectionState>(roundDir(d, roundId), `section-${index}.json`);
  if (!state) throw new Error(`no saved key for section ${index} of round ${roundId}. Without its salt the key can't be opened.`);
  const key = keyFromJson(state.key);
  if (keySeal(d.domain, roundId, index, setter.address, state.salt, key) !== section.keySeal) {
    log("error", "saved key does not match the on-chain seal", { roundId, section: index });
    throw new Error(`the saved key for section ${index} does not match what was sealed on-chain`);
  }
  const reasons = unb64(state.reasons);
  if (contentHash(reasons) !== section.reasonsHash) {
    log("error", "saved reasons do not match the sealed hash", { roundId, section: index });
    throw new Error("the saved reasons do not match the sealed hash");
  }
  const { blobId } = await d.upload(`r${roundId}-s${index}-reasons`, reasons);
  const receipt = await d.send(setter, "revealKey", [roundId, BigInt(index), state.salt, key, blobId], { roundId: roundId.toString(), section: index });
  return { section: index, tx: receipt.transactionHash, reasonsBlobId: blobId };
}

// ── entrant ──

/** Fetch every section's questions from storage, checked against the hashes on Arc. */
export async function fetchQuestions(d: RoundDeps<never>, roundId: bigint): Promise<PublicQuestion[]> {
  const out: PublicQuestion[] = [];
  for (const [i, s] of (await d.getSections(roundId)).entries()) {
    if (!s.isSealed) throw new Error(`section ${i} is not sealed yet`);
    const bytes = await d.fetchVerified(s.questionsBlobId, s.questionsHash, `questions for section ${i}`);
    out.push(...parseQuestions(bytes, s.questionCount).questions);
  }
  return out;
}

interface EntryState {
  status: "prepared" | "sent";
  entrant: Address;
  salt: Hex;
  answers: string[];
  transcriptHash: Hex;
  transcript: string;
  problems: string[];
  commitTx?: Hex;
}
const entryFile = (who: Address) => `entry-${who.toLowerCase()}.json`;

/**
 * Solve, then commit to the answers and the transcript, and stake. Nothing about the answers goes on-chain.
 * Safe to run again after any failure: a saved answer sheet is reused as it is (the solver is not run again).
 */
export async function enter<S extends Signer>(
  d: RoundDeps<S>,
  entrant: S,
  roundId: bigint,
  solver: Solver,
): Promise<{ tx: Hex | null; answers: string[]; problems: string[]; resumed: boolean }> {
  const dir = roundDir(d, roundId);
  const file = entryFile(entrant.address);
  let state = readState<EntryState>(dir, file);
  const resumed = state !== null;
  if (!state) {
    const questions = await fetchQuestions(d as RoundDeps<never>, roundId);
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
      salt: newSalt(d as RoundDeps<never>),
      answers: items.map((i) => i.canonical),
      transcriptHash: contentHash(transcript),
      transcript: b64(transcript),
      problems,
    };
    writeOnce(dir, file, state); // before committing: lose this and the entry can never be opened
  }

  const c = commitment(d.domain, roundId, entrant.address, state.salt, state.answers, state.transcriptHash);
  const onChain = (await d.getEntry(roundId, entrant.address)).commitment;
  if (onChain !== ZERO) {
    if (onChain !== c) {
      log("error", "on-chain commitment differs from the saved entry", { roundId, entrant: entrant.address });
      throw new Error(`${entrant.address} already committed to something other than the entry saved here`);
    }
    if (state.status !== "sent") markState(dir, file, { status: "sent" });
    return { tx: null, answers: state.answers, problems: state.problems, resumed };
  }
  const stake = (await d.getRound(roundId)).stake;
  if (d.balance) {
    // USDC is Arc's gas token, so the wallet needs more than the stake: short, the commit fails as TransferFailed(),
    // or it commits and can't pay to open later. Checked before the approve, so a short wallet spends nothing.
    const have = await d.balance(entrant.address);
    const need = stake + ENTRANT_GAS_RESERVE;
    if (have < need) {
      log("error", "entrant cannot cover the stake plus gas", { roundId, entrant: entrant.address, have, need });
      throw new Error(
        `${entrant.address} holds ${usdcText(have)} USDC; entering needs ${usdcText(need)} USDC: the ${usdcText(stake)} ` +
          `stake plus ${usdcText(ENTRANT_GAS_RESERVE)} for gas to enter, open and claim (USDC is Arc's gas token). ` +
          `Fund the wallet, then run enter again: the saved entry is reused.`,
      );
    }
  }
  await d.ensureAllowance(entrant, stake);
  const receipt = await d.send(entrant, "commit", [roundId, c], { roundId: roundId.toString() });
  markState(dir, file, { status: "sent", commitTx: receipt.transactionHash });
  return { tx: receipt.transactionHash, answers: state.answers, problems: state.problems, resumed };
}

/** Publish the transcript and open the answers. The contract scores them. */
export async function openEntry<S extends Signer>(
  d: RoundDeps<S>,
  entrant: S,
  roundId: bigint,
): Promise<{ tx: Hex | null; score: number | null; transcriptBlobId: string }> {
  const before = await d.getEntry(roundId, entrant.address);
  if (before.revealed) return { tx: null, score: before.score, transcriptBlobId: before.transcriptBlobId };
  const state = readState<EntryState>(roundDir(d, roundId), entryFile(entrant.address));
  if (!state) throw new Error(`no saved entry for ${entrant.address} in round ${roundId}. Without its salt it can't be opened.`);
  const transcript = unb64(state.transcript);
  if (contentHash(transcript) !== state.transcriptHash) {
    log("error", "saved transcript does not match its hash", { roundId, entrant: entrant.address });
    throw new Error("the saved transcript does not match its saved hash");
  }
  const { blobId } = await d.upload(`r${roundId}-entry-${entrant.address.slice(2, 10).toLowerCase()}`, transcript);
  const receipt = await d.send(entrant, "reveal", [roundId, state.salt, state.answers, state.transcriptHash, blobId], { roundId: roundId.toString() });
  // The reveal is done. A failed read of the score afterwards must not make it look as if it failed.
  let score: number | null = null;
  try {
    score = (await d.getEntry(roundId, entrant.address)).score;
  } catch (err) {
    log("warn", "entry opened but its score could not be read", { roundId, tx: receipt.transactionHash, ...errorInfo(err) });
  }
  return { tx: receipt.transactionHash, score, transcriptBlobId: blobId };
}

// ── settlement ──

export const finalize = async <S extends Signer>(d: RoundDeps<S>, by: S, roundId: bigint) =>
  (await d.send(by, "finalize", [roundId], { roundId: roundId.toString() })).transactionHash;
export const cancel = async <S extends Signer>(d: RoundDeps<S>, by: S, roundId: bigint) =>
  (await d.send(by, "cancel", [roundId], { roundId: roundId.toString() })).transactionHash;

export async function claim<S extends Signer>(d: RoundDeps<S>, who: S, roundId: bigint): Promise<{ tx: Hex; amount: bigint } | null> {
  const amount = await d.claimable(roundId, who.address);
  if (amount === 0n) return null;
  const receipt = await d.send(who, "claim", [roundId], { roundId: roundId.toString(), amount: amount.toString() });
  return { tx: receipt.transactionHash, amount };
}

// ── status ──

export interface Status {
  roundId: bigint;
  phase: Phase;
  now: bigint;
  round: RoundView;
  sections: SectionView[];
}

export async function status(d: RoundDeps<never>, roundId: bigint): Promise<Status> {
  const [round, sections, now] = await Promise.all([d.getRound(roundId), d.getSections(roundId), d.now()]);
  return { roundId, phase: phaseOf(round, now), now, round, sections };
}

export type { KeyItem };
