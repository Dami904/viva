// The actions of a private round, wired to the Arc network from src/network.ts (PrivateExam, pinned in src/private-deployment[.mainnet].json) and
// Walrus via Morse. The rules live in src/private-round-ops.ts.

import fs from "node:fs";
import path from "node:path";
import { parseEventLogs, type Account, type Address, type Hex } from "viem";
import { chainNow, ensureAllowance, publicClient, read, send, UnknownOutcome, type ContractRef } from "./chain.js";
import { sealedHome } from "./journal.js";
import { abi } from "./private-abi.js";
import * as ops from "./private-round-ops.js";
import type { PqKeyPair } from "./pq.js";
import type { Solver } from "./round-ops.js";
import { fetchBlob, upload } from "./walrus.js";
import { checkPin, network } from "./network.js";

export interface PrivateDeployment {
  chainId: number;
  address: Address;
  deployTx: Hex;
  deployBlock: number;
  codeHash: Hex;
}

export const PRIVATE_PIN = new URL(`./${network().privatePin}`, import.meta.url);

export function privateDeployment(): PrivateDeployment {
  if (!fs.existsSync(PRIVATE_PIN)) throw new Error(`no src/${network().privatePin}: run \`pnpm ${network().name === "mainnet" ? "deploy:private-mainnet" : "deploy:private-testnet"}\` first`);
  return checkPin(JSON.parse(fs.readFileSync(PRIVATE_PIN, "utf8")) as PrivateDeployment, network().chainId, `src/${network().privatePin}`);
}

const target = (): ContractRef => ({ address: privateDeployment().address, abi });
const r = <T>(fn: string, args: readonly unknown[]) => read<T>(fn, args, target());

/** Arc's RPC refuses log queries over 10,000 blocks (docs/API_NOTES.md); ask for 5,000 at a time. */
const LOG_CHUNK = 5_000n;

async function events(eventName: "Registered" | "CommitteeKeys", roundId: bigint) {
  const pin = privateDeployment();
  const latest = await publicClient.getBlockNumber();
  const out: { args: Record<string, unknown> }[] = [];
  for (let from = BigInt(pin.deployBlock); from <= latest; from += LOG_CHUNK) {
    const to = from + LOG_CHUNK - 1n > latest ? latest : from + LOG_CHUNK - 1n;
    // roundId is an indexed topic: the RPC filters, so only this round's events come back.
    const logs = await publicClient.getContractEvents({ address: pin.address, abi, eventName, args: { roundId }, fromBlock: from, toBlock: to } as never);
    for (const e of logs as unknown as { args: Record<string, unknown> }[]) {
      if (e.args.roundId === roundId) out.push(e);
    }
  }
  return out;
}

const bytesOf = (h: Hex) => new Uint8Array(Buffer.from(h.slice(2), "hex"));

interface RawRound {
  sponsor: Address;
  stake: bigint;
  bond: bigint;
  cancelled: boolean;
  finalized: boolean;
  threshold: number;
  openDeadline: bigint;
  resultDeadline: bigint;
}
interface RawSection extends Omit<ops.PrivateSectionView, "questionCount"> {
  questionCount: number | bigint;
}

function deps(): ops.PrivateDeps<Account> & { getCommittee(id: bigint): Promise<Hex[]>; threshold(id: bigint): Promise<number> } {
  const pin = privateDeployment();
  return {
    domain: { chainId: pin.chainId, contract: pin.address },
    home: path.join(sealedHome(), "private", pin.address.toLowerCase()),
    now: chainNow,
    getRound: (id) => r<RawRound>("getRound", [id]),
    getSections: async (id) => (await r<RawSection[]>("getSections", [id])).map((s) => ({ ...s, questionCount: Number(s.questionCount) })),
    getEntrant: async (id, who) => {
      const e = await r<ops.PrivateEntrantView & { index: number | bigint }>("getEntrant", [id, who]);
      return { ...e, index: Number(e.index) };
    },
    getEntrants: (id) => r<Address[]>("getEntrants", [id]),
    registeredKeys: async (id) => {
      const m = new Map<string, Uint8Array>();
      for (const e of await events("Registered", id)) m.set(String(e.args.entrant).toLowerCase(), bytesOf(e.args.publicKey as Hex));
      return m;
    },
    committeeKemHashes: (id) => r<Hex[]>("getCommitteeKemHashes", [id]),
    committeeKemKeys: async (id) => {
      const [e] = await events("CommitteeKeys", id);
      if (!e) throw new Error(`no CommitteeKeys event for round ${id}`);
      return (e.args.keys as Hex[]).map(bytesOf);
    },
    getCommittee: (id) => r<Hex[]>("getCommittee", [id]),
    threshold: async (id) => Number((await r<RawRound>("getRound", [id])).threshold),
    ensureAllowance: (who, amount) => ensureAllowance(who, amount, pin.address),
    send: (who, fn, args, meta) => send(who, fn, args, meta, target()),
    upload: (label, bytes) => upload(label, bytes),
    fetchBlob: (id) => fetchBlob(id),
  };
}

export async function createRound(sponsor: Account, p: ops.CreatePrivateParams): Promise<{ tx: Hex; roundId: bigint }> {
  let roundId: bigint | undefined;
  const res = await ops.createRound(
    {
      now: chainNow,
      ensureAllowance: (who, amount) => ensureAllowance(who, amount, privateDeployment().address),
      send: async (who, fn, args, meta) => {
        const receipt = await send(who, fn, args, meta, target());
        const [created] = parseEventLogs({ abi, logs: receipt.logs, eventName: "RoundCreated" });
        roundId = (created?.args as { roundId?: bigint } | undefined)?.roundId;
        return { transactionHash: receipt.transactionHash };
      },
    },
    sponsor,
    p,
  );
  if (roundId === undefined) throw new Error(`transaction ${res.tx} emitted no RoundCreated event`);
  return { tx: res.tx, roundId };
}

export const register = (entrant: Account, roundId: bigint, sui = "") => ops.register(deps(), entrant, roundId, sui);
export const sealSection = (setter: Account, roundId: bigint, a: Parameters<typeof ops.sealSection>[3]) => ops.sealSection(deps(), setter, roundId, a);
export const enter = (entrant: Account, roundId: bigint, solver: Solver) => ops.enter(deps(), entrant, roundId, solver);
export const postOpening = (entrant: Account, roundId: bigint) => ops.postOpening(deps(), entrant, roundId);
export const postKey = (setter: Account, roundId: bigint) => ops.postKey(deps(), setter, roundId);
export const scoreRound = (roundId: bigint, member: number, kem: PqKeyPair) =>
  ops.scoreRound(deps() as unknown as ops.PrivateDeps<never>, roundId, member, kem);
export const submitResult = (by: Account, roundId: bigint, result: ops.ScoredRound, sigs: ops.MemberSignature[]) =>
  ops.submitResult(deps(), by, roundId, result, sigs);
export const getCommittee = (roundId: bigint) => r<Hex[]>("getCommittee", [roundId]);
export const cancel = (by: Account, roundId: bigint) => send(by, "cancel", [roundId], { roundId: roundId.toString() }, target());
export const claimable = (roundId: bigint, who: Address) => r<bigint>("claimable", [roundId, who]);
export async function claim(who: Account, roundId: bigint): Promise<{ tx: Hex; amount: bigint } | null> {
  const amount = await claimable(roundId, who.address);
  if (amount === 0n) return null;
  const receipt = await send(who, "claim", [roundId], { roundId: roundId.toString() }, target());
  return { tx: receipt.transactionHash, amount };
}
export const getRound = (roundId: bigint) => r<Record<string, unknown>>("getRound", [roundId]);
export const getScores = (roundId: bigint) => r<number[]>("getScores", [roundId]);
export const getEntrants = (roundId: bigint) => r<Address[]>("getEntrants", [roundId]);


/**
 * createRound, but if the transaction's outcome is unknown (a timeout: it may still land), say how to find the
 * round instead of leaving the sponsor guessing. The journal already holds the hash; never send it again.
 */
export async function createRoundOrExplain(sponsor: Account, p: ops.CreatePrivateParams): Promise<{ tx: Hex; roundId: bigint }> {
  try {
    return await createRound(sponsor, p);
  } catch (err) {
    if (err instanceof UnknownOutcome) {
      throw new Error(
        `${err.message}\nThe round may still have been created. Run \`pnpm viva reconcile\`; once it shows CONFIRMED, the round ID is in that transaction's RoundCreated event (or \`pnpm viva private status --round N\` for the next IDs). Do not run create again until then.`,
        { cause: err },
      );
    }
    throw err;
  }
}
