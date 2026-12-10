// Build the chain part of a round bundle from events and views read at one block. The same function makes the
// bundle (`viva export`) and re-reads the chain when checking one (`viva verify`), so the two can only agree if
// the chain says what the bundle says. Pure: reads go through ChainReader.

import type { Address, Hex } from "viem";
import type { Bundle, BundleEntry, BundleEvent, BundleSection } from "./bundle.js";
import { keyToJson } from "./exam.js";
import type { EntryView, RoundView, SectionView } from "./round-ops.js";
import type { KeyItem } from "./core.js";

export type ChainPart = Omit<Bundle, "blobs">;

/** The chain was read, and the round is not there. A fact about the record, not an outage. */
export class RecordMissing extends Error {
  override name = "RecordMissing";
}

export interface RoundEvent {
  eventName: string;
  args: Record<string, unknown>;
  blockNumber: bigint;
  logIndex: number;
  transactionHash: Hex;
}

export interface ChainReader {
  chainId: number;
  contract: Address;
  /** Decoded events of the contract in [from, to], oldest first. */
  events(from: bigint, to: bigint): Promise<RoundEvent[]>;
  getRound(roundId: bigint, block: bigint): Promise<RoundView>;
  getSections(roundId: bigint, block: bigint): Promise<SectionView[]>;
  getEntry(roundId: bigint, who: Address, block: bigint): Promise<EntryView>;
  claimable(roundId: bigint, who: Address, block: bigint): Promise<bigint>;
  /** The contract's roundCount at a block: the only way to know a round doesn't exist, as opposed to unseen. */
  roundCount(block: bigint): Promise<bigint>;
}

/** The logs read don't agree with the contract's own counts: the RPC dropped some. An outage, not a verdict. */
export class IncompleteLogs extends Error {
  override name = "IncompleteLogs";
}

/** Arc's RPC refuses one log query much wider than 10,000 blocks; stay well under it. */
export const LOG_SPAN = 5000n;
/** At most this many log queries for one round (100 million blocks, about 18 months of Arc at 0.5 s). */
export const MAX_LOG_QUERIES = 20_000n;
/** Log ranges read at once. */
export const LOG_CONCURRENCY = 4;

/** A bundle can't speak for a block the chain hasn't reached. */
export function assertNotAhead(asOfBlock: bigint, head: bigint): void {
  if (asOfBlock > head) throw new Error(`the bundle claims block ${asOfBlock}, but Arc is only at ${head}`);
}

export async function roundEvents(r: ChainReader, roundId: bigint, from: bigint, to: bigint): Promise<RoundEvent[]> {
  if (to < from) throw new Error(`block range ${from}..${to} is empty`);
  if ((to - from) / LOG_SPAN + 1n > MAX_LOG_QUERIES) throw new Error(`block range ${from}..${to} is too wide to scan`);
  const ranges: [bigint, bigint][] = [];
  for (let a = from; a <= to; a += LOG_SPAN) ranges.push([a, a + LOG_SPAN - 1n < to ? a + LOG_SPAN - 1n : to]);
  // A few ranges at a time, kept in block order. Any failed range fails the whole read: a partial record is never used.
  const out: RoundEvent[] = [];
  for (let i = 0; i < ranges.length; i += LOG_CONCURRENCY) {
    const pages = await Promise.all(ranges.slice(i, i + LOG_CONCURRENCY).map(([a, b]) => r.events(a, b)));
    for (const page of pages) for (const e of page) if (e.args.roundId === roundId) out.push(e);
  }
  return out;
}

const low = (a: string) => a.toLowerCase() as Address;

export async function buildChainPart(r: ChainReader, roundId: bigint, fromBlock: bigint, asOfBlock: bigint): Promise<ChainPart> {
  const evs = await roundEvents(r, roundId, fromBlock, asOfBlock);
  const created = evs.find((e) => e.eventName === "RoundCreated");
  if (!created) {
    // Missing logs alone prove nothing: ask the contract whether the round exists.
    const count = await r.roundCount(asOfBlock);
    if (roundId < 1n || roundId > count) throw new RecordMissing(`round ${roundId} does not exist on this contract at block ${asOfBlock} (${count} rounds)`);
    throw new IncompleteLogs(`round ${roundId} exists but no RoundCreated log was returned between blocks ${fromBlock} and ${asOfBlock}`);
  }
  const c = created.args as {
    sponsor: Address; prize: bigint; stake: bigint; bond: bigint; setters: readonly Address[]; questionCounts: readonly number[];
    assembleDeadline: bigint; commitDuration: number; keyDuration: number; revealDuration: number;
  };
  const [round, sections] = await Promise.all([r.getRound(roundId, asOfBlock), r.getSections(roundId, asOfBlock)]);

  const keyOpened = new Map<number, { keySalt: Hex; key: KeyItem[]; reasonsBlobId: string }>();
  for (const e of evs.filter((e) => e.eventName === "KeyRevealed")) {
    const a = e.args as { section: bigint; keySalt: Hex; key: readonly KeyItem[]; reasonsBlobId: string };
    keyOpened.set(Number(a.section), { keySalt: a.keySalt, key: [...a.key], reasonsBlobId: a.reasonsBlobId });
  }
  const bSections: BundleSection[] = sections.map((s: SectionView, i) => {
    const o = keyOpened.get(i);
    return {
      setter: low(s.setter),
      questionCount: Number(s.questionCount),
      keySeal: s.keySeal,
      questionsHash: s.questionsHash,
      reasonsHash: s.reasonsHash,
      questionsBlobId: s.questionsBlobId,
      bondClaimed: s.bondClaimed,
      opened: o ? { keySalt: o.keySalt, key: keyToJson(o.key.map((k) => ({ ...k, accept: [...k.accept] }))), reasonsBlobId: o.reasonsBlobId } : null,
    };
  });

  const revealed = new Map<string, { salt: Hex; answers: string[]; transcriptHash: Hex; transcriptBlobId: string; score: number }>();
  for (const e of evs.filter((e) => e.eventName === "Revealed")) {
    const a = e.args as { entrant: Address; salt: Hex; answers: readonly string[]; transcriptHash: Hex; transcriptBlobId: string; score: number };
    revealed.set(low(a.entrant), { salt: a.salt, answers: [...a.answers], transcriptHash: a.transcriptHash, transcriptBlobId: a.transcriptBlobId, score: Number(a.score) });
  }
  const entrants = evs.filter((e) => e.eventName === "Committed").map((e) => low(e.args.entrant as Address));
  const entries: BundleEntry[] = [];
  for (const who of entrants) {
    const v = await r.getEntry(roundId, who, asOfBlock);
    entries.push({ entrant: who, commitment: v.commitment, claimed: v.claimed, opened: revealed.get(who) ?? null });
  }

  // Everyone the rules could owe: sponsor, setters, entrants. Claimed amounts come from Claimed events.
  const claimedAmount = new Map<string, bigint>();
  for (const e of evs.filter((e) => e.eventName === "Claimed")) {
    const a = low(e.args.account as Address);
    claimedAmount.set(a, (claimedAmount.get(a) ?? 0n) + (e.args.amount as bigint));
  }
  // A claim pays all of a party's roles at once and emits one Claimed log; the contract flags each role it paid.
  // So the accounts with a Claimed log must be exactly the parties with a claimed flag, or the RPC lost logs.
  const flagged = new Set<string>();
  if (round.sponsorClaimed) flagged.add(low(c.sponsor));
  for (const s of bSections) if (s.bondClaimed) flagged.add(s.setter);
  for (const e of entries) if (e.claimed) flagged.add(e.entrant);
  const logged = new Set(claimedAmount.keys());
  const claimCounts = new Map<string, number>();
  for (const e of evs.filter((e) => e.eventName === "Claimed")) claimCounts.set(low(e.args.account as Address), (claimCounts.get(low(e.args.account as Address)) ?? 0) + 1);
  if (flagged.size !== logged.size || [...flagged].some((a) => !logged.has(a)) || [...claimCounts.values()].some((n) => n !== 1)) {
    throw new IncompleteLogs(`Claimed logs name ${logged.size} account(s), but the contract has ${flagged.size} party(ies) marked as claimed`);
  }
  const parties = [...new Set([low(c.sponsor), ...c.setters.map(low), ...entrants])];
  const payouts: Bundle["payouts"] = [];
  for (const p of parties.sort()) {
    const still = await r.claimable(roundId, p, asOfBlock);
    const done = claimedAmount.get(p) ?? 0n;
    if (still + done > 0n) payouts.push({ account: p, amount: (still + done).toString(), claimed: still === 0n });
  }

  // Cross-check the logs against the contract's own counters, so a dropped log can't pass as the record.
  const count = (name: string) => evs.filter((e) => e.eventName === name).length;
  const rvc: RoundView = round;
  const checks: [string, number, number][] = [
    ["Committed", count("Committed"), Number(rvc.entrants)],
    ["Revealed", count("Revealed"), Number(rvc.revealed)],
    ["KeyRevealed", count("KeyRevealed"), Number(rvc.revealedSections)],
    ["SectionSealed", count("SectionSealed"), Number(rvc.sealedSections)],
  ];
  for (const [name, seen, want] of checks) {
    if (seen !== want) throw new IncompleteLogs(`${seen} ${name} logs returned, but the contract counts ${want}`);
  }

  const events: BundleEvent[] = evs.map((e) => ({ name: e.eventName, block: Number(e.blockNumber), logIndex: e.logIndex, tx: e.transactionHash }));
  const rv: RoundView = round;
  return {
    format: "viva-bundle-v1",
    chainId: r.chainId,
    contract: low(r.contract),
    roundId: roundId.toString(),
    createdBlock: Number(created.blockNumber),
    asOfBlock: Number(asOfBlock),
    terms: {
      sponsor: low(c.sponsor),
      prize: c.prize.toString(),
      stake: c.stake.toString(),
      bond: c.bond.toString(),
      setters: c.setters.map(low),
      questionCounts: c.questionCounts.map(Number),
      assembleDeadline: c.assembleDeadline.toString(),
      commitDuration: Number(c.commitDuration),
      keyDuration: Number(c.keyDuration),
      revealDuration: Number(c.revealDuration),
    },
    opened:
      rv.commitDeadline === 0n
        ? null
        : { commitDeadline: rv.commitDeadline.toString(), keyDeadline: rv.keyDeadline.toString(), revealDeadline: rv.revealDeadline.toString() },
    cancelled: rv.cancelled,
    finalized: rv.finalized,
    sponsorClaimed: rv.sponsorClaimed,
    result: {
      revealedSections: Number(rv.revealedSections),
      bestScore: Number(rv.bestScore),
      winners: Number(rv.winners),
      entrants: Number(rv.entrants),
      revealed: Number(rv.revealed),
    },
    sections: bSections,
    entries,
    payouts,
    events,
  };
}
