// The site's "Open rounds" list: which rounds are still open, the deadline that matters now, and the exact
// commands for that phase on that network.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { RoundView } from "../src/round-ops.js";
import type { OpenRound } from "../web/open-rounds.js";
import { describeOpen, mergeOpenReads, OPEN_ROUNDS_SCAN, readOpenRounds } from "../web/open-rounds.js";

const base: RoundView = {
  sponsor: "0x00000000000000000000000000000000000000aa", sectionCount: 2, sealedSections: 2, revealedSections: 0,
  questionCount: 6, bestScore: 0, cancelled: false, finalized: false, sponsorClaimed: false, entrants: 1, revealed: 0,
  winners: 0, assembleDeadline: 1000n, commitDuration: 600, keyDuration: 600, revealDuration: 900,
  commitDeadline: 2000n, keyDeadline: 2600n, revealDeadline: 3500n, prize: 100_000n, stake: 20_000n, bond: 20_000n,
};
const round = (o: Partial<RoundView>) => ({ ...base, ...o });
const cmds = (o: ReturnType<typeof describeOpen>) => o!.steps.map((s) => s.cmd).join("\n");

test("finished and cancelled rounds aren't listed", () => {
  assert.equal(describeOpen("mainnet", 1, round({ finalized: true }), 1500n), null);
  assert.equal(describeOpen("mainnet", 1, round({ cancelled: true }), 1500n), null);
});

test("entries open: the commit deadline, and how to read the questions and enter, with the mainnet prefix", () => {
  const o = describeOpen("mainnet", 4, round({}), 1500n)!;
  assert.equal(o.phase, "commit");
  assert.equal(o.deadline, 2000n);
  assert.match(o.deadlineLabel, /entries close/i);
  assert.match(cmds(o), /^pnpm live:mainnet questions --round 4$/m);
  assert.match(cmds(o), /^pnpm live:mainnet enter --round 4 --as <your-wallet> --model <gemini-model-id>$/m);
  assert.deepEqual([o.prize, o.stake, o.bond, o.entrants, o.questions], [100_000n, 20_000n, 20_000n, 1, 6]);
});

test("testnet commands use pnpm viva", () => {
  assert.match(cmds(describeOpen("testnet", 2, round({}), 1500n)), /^pnpm viva enter --round 2 /m);
});

test("each later phase names its own deadline and command", () => {
  const assembling = describeOpen("testnet", 3, round({ commitDeadline: 0n, sealedSections: 1 }), 500n)!;
  assert.equal(assembling.deadline, 1000n);
  assert.match(cmds(assembling), /seal --round 3 --as <setter>/);
  const expired = describeOpen("testnet", 3, round({ commitDeadline: 0n, sealedSections: 1 }), 1500n)!;
  assert.equal(expired.deadline, null);
  assert.match(cmds(expired), /cancel --round 3/);
  const keys = describeOpen("testnet", 3, round({}), 2100n)!;
  assert.equal(keys.deadline, 2600n);
  assert.match(cmds(keys), /open-key --round 3 --as <setter>/);
  const reveal = describeOpen("testnet", 3, round({ revealedSections: 2 }), 2700n)!;
  assert.equal(reveal.phase, "entry-reveal");
  assert.equal(reveal.deadline, 3500n);
  assert.match(cmds(reveal), /open --round 3 --as <your-wallet>/);
  const ready = describeOpen("testnet", 3, round({ revealedSections: 2 }), 3600n)!;
  assert.equal(ready.deadline, null);
  assert.match(cmds(ready), /finalize --round 3[\s\S]*claim --round 3 --as <your-wallet>/);
});

test("the list looks back a bounded number of rounds", () => {
  assert.ok(OPEN_ROUNDS_SCAN > 0 && OPEN_ROUNDS_SCAN <= 20);
});

test("reading: the most recent rounds, as of one block, timed by that block's clock", async () => {
  const asked: string[] = [];
  const client = {
    getBlock: async () => ({ number: 77n, timestamp: 1500n }),
    readContract: async (q: { functionName: string; args?: readonly bigint[]; blockNumber?: bigint }) => {
      assert.equal(q.blockNumber, 77n, "every read is pinned to the same block");
      asked.push(`${q.functionName}${q.args ? ` ${q.args[0]}` : ""}`);
      if (q.functionName === "roundCount") return 12n;
      return q.args![0] === 12n ? base : { ...base, finalized: true };
    },
  };
  const got = await readOpenRounds(client as never, "0x00000000000000000000000000000000000000cc", "mainnet");
  assert.deepEqual(asked, ["roundCount", ...Array.from({ length: OPEN_ROUNDS_SCAN }, (_, i) => `getRound ${12 - i}`)]);
  assert.deepEqual(got.rounds.map((r) => r.roundId), [12]);
  assert.equal(got.now, 1500n);
  assert.equal(got.truncated, true, "12 rounds, 10 read: older ones weren't looked at");
});

test("reading: one round that can't be read fails the whole network, rather than dropping that round", async () => {
  const client = {
    getBlock: async () => ({ number: 1n, timestamp: 1500n }),
    readContract: async (q: { functionName: string; args?: readonly bigint[] }) => {
      if (q.functionName === "roundCount") return 2n;
      if (q.args![0] === 1n) throw new Error("rpc down");
      return base;
    },
  };
  await assert.rejects(readOpenRounds(client as never, "0x00000000000000000000000000000000000000cc", "testnet"), /rpc down/);
});

test("the page's message: a network that couldn't be read is never reported as having nothing open", () => {
  const open = describeOpen("mainnet", 3, round({}), 1500n)!;
  const ok = (rounds: OpenRound[], truncated = false) => ({ ok: true as const, rounds, truncated });
  const failed = { ok: false as const };
  assert.deepEqual(mergeOpenReads({ testnet: ok([]), mainnet: ok([]) }).empty, "No round is open right now.");
  assert.match(mergeOpenReads({ testnet: ok([]), mainnet: ok([], true) }).empty!, /among the latest 10/);
  const one = mergeOpenReads({ testnet: failed, mainnet: ok([]) });
  assert.equal(one.empty, null, "not 'nothing open': testnet is unknown");
  assert.match(one.warning!, /Could not read Arc testnet/);
  const both = mergeOpenReads({ testnet: failed, mainnet: failed });
  assert.equal(both.empty, null);
  assert.match(both.warning!, /Could not read Arc testnet or Arc mainnet/);
  const shown = mergeOpenReads({ testnet: failed, mainnet: ok([open]) });
  assert.deepEqual(shown.rounds, [open]);
  assert.match(shown.warning!, /Arc testnet/);
});
