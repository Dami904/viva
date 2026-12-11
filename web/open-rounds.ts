// The site's "Open rounds" list: for a round that isn't over, its phase, the deadline that matters now, and the
// exact commands for that phase on that network. Pure: the page reads the rounds, this decides what to show.

import { abi } from "../src/abi.js";
import { phaseOf, type Phase } from "../src/phase.js";
import type { RoundView } from "../src/round-ops.js";

/** How many of a network's most recent rounds the page reads. An open round is always a recent one. */
export const OPEN_ROUNDS_SCAN = 10;

export interface OpenRound {
  net: "testnet" | "mainnet";
  roundId: number;
  phase: Phase;
  /** Chain time (seconds) of the deadline that matters in this phase, or null when nothing is waiting on time. */
  deadline: bigint | null;
  deadlineLabel: string;
  prize: bigint;
  stake: bigint;
  bond: bigint;
  entrants: number;
  questions: number;
  steps: { who: string; cmd: string }[];
}

export function describeOpen(net: OpenRound["net"], roundId: number, r: RoundView, now: bigint): OpenRound | null {
  const phase = phaseOf(r, now);
  if (phase === "finalized" || phase === "cancelled") return null;
  const cli = net === "mainnet" ? "pnpm live:mainnet" : "pnpm viva";
  const run = (args: string) => `${cli} ${args}`;
  const n = `--round ${roundId}`;
  const at = (deadline: bigint | null, deadlineLabel: string, steps: OpenRound["steps"]) => ({ deadline, deadlineLabel, steps });
  const what =
    phase === "assembling"
      ? at(r.assembleDeadline, "setters must seal by", [
          { who: "Each setter on the panel", cmd: run(`seal ${n} --as <setter> --exam <your-section.json>`) },
          { who: "Entrants", cmd: "Entries open once every setter has sealed." },
        ])
      : phase === "assembly-expired"
        ? at(null, "the panel didn't all seal in time", [{ who: "Anyone (full refunds)", cmd: run(`cancel ${n}`) }])
        : phase === "commit"
          ? at(r.commitDeadline, "entries close", [
              { who: "Read the questions", cmd: run(`questions ${n}`) },
              { who: "Enter with a Gemini model", cmd: run(`enter ${n} --as <your-wallet> --model <gemini-model-id>`) },
              { who: "Or with your own answers", cmd: run(`enter ${n} --as <your-wallet> --answers <answers.json>`) },
            ])
          : phase === "key-reveal"
            ? at(r.keyDeadline, "setters open their keys until", [{ who: "Each setter", cmd: run(`open-key ${n} --as <setter>`) }])
            : phase === "entry-reveal"
              ? at(r.revealDeadline, "entrants open their answers until", [{ who: "Each entrant", cmd: run(`open ${n} --as <your-wallet>`) }])
              : at(null, "ready to settle", [
                  { who: "Anyone", cmd: run(`finalize ${n}`) },
                  { who: "Then each party", cmd: run(`claim ${n} --as <your-wallet>`) },
                ]);
  return {
    net, roundId, phase, ...what,
    prize: r.prize, stake: r.stake, bond: r.bond, entrants: r.entrants, questions: r.questionCount,
  };
}

/** The chain reads readOpenRounds needs; a viem PublicClient has them. */
export interface OpenRoundsClient {
  getBlock(): Promise<{ number: bigint; timestamp: bigint }>;
  readContract(q: { address: `0x${string}`; abi: unknown; functionName: string; args?: readonly unknown[]; blockNumber?: bigint }): Promise<unknown>;
}

/** The network's most recent rounds that aren't over, newest first, all read as of one block and timed by its clock. */
export async function readOpenRounds(client: OpenRoundsClient, contract: `0x${string}`, net: OpenRound["net"]) {
  const block = await client.getBlock();
  const read = (functionName: string, args?: readonly unknown[]) =>
    client.readContract({ address: contract, abi, functionName, ...(args ? { args } : {}), blockNumber: block.number });
  const count = Number(await read("roundCount"));
  const ids = Array.from({ length: Math.min(OPEN_ROUNDS_SCAN, count) }, (_, i) => count - i);
  const views = await Promise.all(ids.map((id) => read("getRound", [BigInt(id)]) as Promise<RoundView>));
  const rounds = views.flatMap((v, i) => describeOpen(net, ids[i]!, v, block.timestamp) ?? []);
  return { rounds, now: block.timestamp, block: block.number, truncated: count > OPEN_ROUNDS_SCAN };
}

export type NetRead = { ok: true; rounds: OpenRound[]; truncated: boolean } | { ok: false };

const NET_LABEL: Record<OpenRound["net"], string> = { testnet: "Arc testnet", mainnet: "Arc mainnet" };

/**
 * What the page says after reading both networks. `empty` is the "nothing open" message, and is null whenever a
 * network couldn't be read: an unread network is unknown, never reported as having nothing open.
 */
export function mergeOpenReads(reads: Record<OpenRound["net"], NetRead>) {
  const nets = ["mainnet", "testnet"] as const;
  const failed = (["testnet", "mainnet"] as const).filter((n) => !reads[n].ok).map((n) => NET_LABEL[n]);
  const rounds = nets.flatMap((n) => { const r = reads[n]; return r.ok ? r.rounds : []; });
  const truncated = nets.some((n) => { const r = reads[n]; return r.ok && r.truncated; });
  const warning = failed.length
    ? `Could not read ${failed.join(" or ")}, so rounds there may be missing. The list tries again every minute.`
    : null;
  const empty = rounds.length || failed.length
    ? null
    : truncated ? `No round is open among the latest ${OPEN_ROUNDS_SCAN} on each network.` : "No round is open right now.";
  return { rounds, warning, empty };
}
