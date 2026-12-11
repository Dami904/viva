// Reading a round from the chain, replayed offline from the real round-1 record: the logs and views the contract
// gave are rebuilt from the bundle, then one log at a time is dropped to show a lossy RPC is an outage.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, test } from "node:test";
import type { Address, Hex } from "viem";
import { ORIGINAL } from "../scripts/fixtures.js";
import { chainPart, type Bundle } from "../src/bundle.js";
// The example rounds ran on v1 of the testnet contract, now retired.
import deployment from "../src/retired/deployment.testnet.v1.json" with { type: "json" };
import { keyFromJson } from "../src/exam.js";
import { assertNotAhead, buildChainPart, IncompleteLogs, type ChainReader, type RoundEvent } from "../src/export-ops.js";
import { verify, type Report, type VerifyDeps } from "../src/verify.js";
import { EXIT, runVerify } from "../src/verify-cli.js";

beforeEach(() => {
  process.env.SEALED_QUIET = "1";
});

const original = JSON.parse(fs.readFileSync(ORIGINAL, "utf8")) as Bundle;
const ROUND = BigInt(original.roundId);

/** The logs round 1 emitted, rebuilt from the bundle in the order recorded. */
function replayLogs(b: Bundle): RoundEvent[] {
  const next = new Map<string, number>();
  const opened = b.entries.filter((e) => e.opened);
  const claimed = b.payouts.filter((p) => p.claimed);
  return b.events.map((ev) => {
    const i = next.get(ev.name) ?? 0;
    next.set(ev.name, i + 1);
    const t = b.terms;
    const args: Record<string, unknown> = { roundId: ROUND };
    if (ev.name === "RoundCreated") Object.assign(args, {
      sponsor: t.sponsor, prize: BigInt(t.prize), stake: BigInt(t.stake), bond: BigInt(t.bond), setters: t.setters, questionCounts: t.questionCounts,
      assembleDeadline: BigInt(t.assembleDeadline), commitDuration: t.commitDuration, keyDuration: t.keyDuration, revealDuration: t.revealDuration,
    });
    if (ev.name === "KeyRevealed") {
      const [si, s] = [...b.sections.entries()].filter(([, s]) => s.opened)[i]!;
      Object.assign(args, { section: BigInt(si), keySalt: s.opened!.keySalt, key: keyFromJson(s.opened!.key), reasonsBlobId: s.opened!.reasonsBlobId });
    }
    if (ev.name === "Committed") Object.assign(args, { entrant: b.entries[i]!.entrant });
    if (ev.name === "Revealed") Object.assign(args, { entrant: opened[i]!.entrant, ...opened[i]!.opened });
    if (ev.name === "Claimed") Object.assign(args, { account: claimed[i]!.account, amount: BigInt(claimed[i]!.amount) });
    return { eventName: ev.name, args, blockNumber: BigInt(ev.block), logIndex: ev.logIndex, transactionHash: ev.tx };
  });
}

function reader(b: Bundle, logs: RoundEvent[] = replayLogs(b)): ChainReader {
  const sealed = b.sections.filter((s) => s.keySeal !== `0x${"0".repeat(64)}`).length;
  return {
    chainId: b.chainId,
    contract: b.contract,
    events: async (from, to) => logs.filter((l) => l.blockNumber >= from && l.blockNumber <= to),
    getRound: async () => ({
      sponsor: b.terms.sponsor, sectionCount: b.sections.length, sealedSections: sealed, revealedSections: b.result.revealedSections,
      questionCount: 0, bestScore: b.result.bestScore, cancelled: b.cancelled, finalized: b.finalized, sponsorClaimed: b.sponsorClaimed,
      entrants: b.result.entrants, revealed: b.result.revealed, winners: b.result.winners,
      assembleDeadline: BigInt(b.terms.assembleDeadline), commitDuration: 0, keyDuration: 0, revealDuration: 0,
      commitDeadline: BigInt(b.opened?.commitDeadline ?? 0), keyDeadline: BigInt(b.opened?.keyDeadline ?? 0), revealDeadline: BigInt(b.opened?.revealDeadline ?? 0),
      prize: 0n, stake: 0n, bond: 0n,
    }),
    getSections: async () => b.sections.map((s) => ({ ...s, offset: 0, isSealed: true, keyRevealed: s.opened !== null, reasonsBlobId: s.opened?.reasonsBlobId ?? "" })),
    getEntry: async (_id, who) => {
      const e = b.entries.find((x) => x.entrant === who.toLowerCase())!;
      return { commitment: e.commitment, transcriptHash: e.opened?.transcriptHash ?? `0x${"0".repeat(64)}`, score: e.opened?.score ?? 0, revealed: !!e.opened, claimed: e.claimed, transcriptBlobId: "" };
    },
    claimable: async (_id, who: Address) => {
      const p = b.payouts.find((x) => x.account === who.toLowerCase());
      return p && !p.claimed ? BigInt(p.amount) : 0n;
    },
    roundCount: async () => ROUND + 3n,
  };
}

const span = (b: Bundle) => [BigInt(b.createdBlock) - 10n, BigInt(b.asOfBlock)] as const;

test("the replay harness rebuilds the real round-1 record exactly", async () => {
  const [from, to] = span(original);
  assert.deepEqual(await buildChainPart(reader(original), ROUND, from, to), chainPart(original));
});

for (const name of ["Committed", "Revealed", "KeyRevealed", "SectionSealed", "Claimed"]) {
  test(`a dropped ${name} log is an outage (IncompleteLogs), never a different record`, async () => {
    const logs = replayLogs(original);
    const at = logs.findIndex((l) => l.eventName === name);
    assert.ok(at >= 0, `round 1 has a ${name} log`);
    logs.splice(at, 1);
    const [from, to] = span(original);
    await assert.rejects(buildChainPart(reader(original, logs), ROUND, from, to), (e: Error) => e instanceof IncompleteLogs);
  });
}

test("a Claimed log repeated for the same account is an outage too", async () => {
  const logs = replayLogs(original);
  logs.push({ ...logs.find((l) => l.eventName === "Claimed")!, logIndex: 99 });
  const [from, to] = span(original);
  await assert.rejects(buildChainPart(reader(original, logs), ROUND, from, to), (e: Error) => e instanceof IncompleteLogs);
});

test("a bundle can't be checked as of a block the chain hasn't reached", () => {
  assert.throws(() => assertNotAhead(101n, 100n), /only at 100/);
  assert.doesNotThrow(() => assertNotAhead(100n, 100n));
});

test("a contract running the pinned build at another address gets a note", async () => {
  const d: VerifyDeps = {
    pinnedCodeHash: deployment.codeHash as Hex,
    pinnedAddress: "0x0000000000000000000000000000000000000001",
    readChain: async () => chainPart(original),
    codeHash: async () => deployment.codeHash as Hex,
    fetchBlob: async (id) => ({ kind: "ok", bytes: new Uint8Array(Buffer.from(original.blobs[id]!, "base64")) }),
  };
  const r = await verify(original, d);
  assert.equal(r.verdict, "VERIFIED");
  assert.ok(r.warnings.some((w) => w.includes("is not the pinned deployment")));
});

// ── retired contract versions ──

const V2 = `0x${"2".repeat(64)}` as Hex;
const retiredDeps = (code: Hex, retired: { address: string; codeHash: Hex }[]): VerifyDeps => ({
  pinnedCodeHash: V2,
  pinnedAddress: "0x0000000000000000000000000000000000000002",
  retired,
  readChain: async () => chainPart(original),
  codeHash: async () => code,
  fetchBlob: async (id) => ({ kind: "ok", bytes: new Uint8Array(Buffer.from(original.blobs[id]!, "base64")) }),
});

test("a round on a retired deployment verifies against that deployment's own pinned build", async () => {
  const v1 = deployment.codeHash as Hex;
  const r = await verify(original, retiredDeps(v1, [{ address: original.contract.toUpperCase().replace("0X", "0x"), codeHash: v1 }]));
  assert.equal(r.verdict, "VERIFIED", JSON.stringify(r.findings));
  assert.ok(r.warnings.some((w) => w.includes("an earlier version")), "the page says it ran on an earlier version");
  assert.ok(!r.warnings.some((w) => w.includes("is not the pinned deployment")));
});

test("a retired build is trusted only at its own address", async () => {
  const v1 = deployment.codeHash as Hex;
  const elsewhere = await verify(original, retiredDeps(v1, [{ address: "0x00000000000000000000000000000000000000aa", codeHash: v1 }]));
  assert.equal(elsewhere.verdict, "CAN'T CERTIFY", "an unknown build is never vouched for");
  assert.deepEqual(elsewhere.findings.map((f) => f.code), ["contract_unpinned"]);
  // the retired address running anything but its pinned build is refused, even the current build
  const swapped = await verify(original, retiredDeps(V2, [{ address: original.contract, codeHash: v1 }]));
  assert.equal(swapped.verdict, "CAN'T CERTIFY");
  assert.deepEqual(swapped.findings.map((f) => f.code), ["contract_unpinned"]);
});

// ── exit codes of `viva verify` ──

const report = (verdict: Report["verdict"]): Report => ({ verdict, findings: [], warnings: [], checked: [], asOfBlock: 1 });
const quiet = () => {};

test("exit codes: a file that can't be read, or a check that crashes, is 3, never REFUSED", async () => {
  assert.equal(await runVerify(path.join(os.tmpdir(), "no-such-viva-bundle.json"), async () => report("VERIFIED"), quiet), EXIT.COULD_NOT_RUN);
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "viva-cli-")), "b.json");
  fs.writeFileSync(f, "{}");
  assert.equal(await runVerify(f, async () => Promise.reject(new Error("boom")), quiet), EXIT.COULD_NOT_RUN);
  assert.equal(await runVerify(f, async () => report("VERIFIED"), quiet), 0);
  assert.equal(await runVerify(f, async () => report("REFUSED"), quiet), 1);
  assert.equal(await runVerify(f, async () => report("CAN'T CERTIFY"), quiet), 2);
});

test("exit codes: a file that isn't JSON is checked as a malformed bundle", async () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "viva-cli-")), "b.json");
  fs.writeFileSync(f, "not json");
  let seen: unknown;
  await runVerify(f, async (x) => ((seen = x), report("REFUSED")), quiet);
  assert.deepEqual(seen, { notJson: true });
});

test("end to end: logs lost by the RPC make the verdict CAN'T CERTIFY, not REFUSED", async () => {
  const d: VerifyDeps = {
    pinnedCodeHash: deployment.codeHash as Hex,
    readChain: async () => Promise.reject(new IncompleteLogs("1 Committed logs returned, but the contract counts 2")),
    codeHash: async () => deployment.codeHash as Hex,
    fetchBlob: async (id) => ({ kind: "ok", bytes: new Uint8Array(Buffer.from(original.blobs[id]!, "base64")) }),
  };
  const r = await verify(original, d);
  assert.equal(r.verdict, "CAN'T CERTIFY");
  assert.deepEqual(r.findings.map((f) => f.code), ["evidence_unavailable"]);
});

test("log ranges read in parallel still come back in block order, and one failed range fails the read", async () => {
  const [from, to] = span(original);
  const logs = replayLogs(original);
  // Answer the later ranges first: the result must not depend on which request finishes first.
  const slowFirst: ChainReader = { ...reader(original, logs), events: async (a, b) => {
    await new Promise((r) => setTimeout(r, Number(10n - ((a / 5000n) % 10n))));
    return logs.filter((l) => l.blockNumber >= a && l.blockNumber <= b);
  } };
  assert.deepEqual(await buildChainPart(slowFirst, ROUND, from - 40_000n, to), chainPart(original));
  let n = 0;
  const flaky: ChainReader = { ...reader(original, logs), events: async (a, b) => {
    if (++n === 3) throw new Error("rpc hiccup");
    return logs.filter((l) => l.blockNumber >= a && l.blockNumber <= b);
  } };
  await assert.rejects(buildChainPart(flaky, ROUND, from - 40_000n, to), /rpc hiccup/);
});
