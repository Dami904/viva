// The verifier against the real round-1 bundle and every tampered fixture, with Arc and Walrus replayed offline
// from the real record.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import type { Hex } from "viem";
import { fixtureFiles, OUT, ORIGINAL, type Evidence } from "../scripts/fixtures.js";
import { chainPart, type Bundle } from "../src/bundle.js";
// The example rounds ran on v1 of the testnet contract, now retired.
import deployment from "../src/retired/deployment.testnet.v1.json" with { type: "json" };
import { verify, type Code, type VerifyDeps } from "../src/verify.js";

const original = JSON.parse(fs.readFileSync(ORIGINAL, "utf8")) as Bundle;
const PIN = deployment.codeHash as Hex;

function evidence(kind: Evidence): VerifyDeps {
  const down = async () => Promise.reject(new Error("connect ECONNREFUSED"));
  return {
    pinnedCodeHash: kind === "other-pin" ? (`0x${"ab".repeat(32)}` as Hex) : PIN,
    readChain: kind === "rpc-down" ? down : async () => structuredClone(chainPart(original)),
    codeHash: kind === "rpc-down" ? down : async () => PIN,
    fetchBlob: async (id) => {
      if (kind === "walrus-down") return { kind: "unavailable", why: "503" };
      const copy = original.blobs[id];
      return copy ? { kind: "ok", bytes: new Uint8Array(Buffer.from(copy, "base64")) } : { kind: "missing" };
    },
  };
}

test("the committed fixtures are exactly what scripts/fixtures.ts makes (run `pnpm fixtures` after changing it)", () => {
  for (const [name, body] of fixtureFiles(original)) assert.equal(fs.readFileSync(path.join(OUT, name), "utf8"), body, name);
});

const manifest = JSON.parse(fs.readFileSync(path.join(OUT, "manifest.json"), "utf8")) as {
  name: string; file: string; evidence: Evidence; expect: { verdict: string; code: Code | null };
}[];

for (const f of manifest) {
  test(`fixture ${f.name}: ${f.expect.verdict}${f.expect.code ? ` ${f.expect.code}` : ""}`, async () => {
    const input = JSON.parse(fs.readFileSync(path.join(OUT, f.file), "utf8"));
    const r = await verify(input, evidence(f.evidence));
    assert.equal(r.verdict, f.expect.verdict, JSON.stringify(r.findings));
    if (f.expect.code) assert.ok(r.findings.some((x) => x.code === f.expect.code), `${f.expect.code} not in ${JSON.stringify(r.findings)}`);
    else assert.deepEqual(r.findings, []);
  });
}

test("a missing round on Arc is a record mismatch, not an outage", async () => {
  const { RecordMissing } = await import("../src/export-ops.js");
  const r = await verify(original, { ...evidence("honest"), readChain: async () => Promise.reject(new RecordMissing("no round")) });
  assert.equal(r.verdict, "REFUSED");
  assert.equal(r.findings[0]!.code, "record_mismatch");
});

test("Walrus serving different bytes for a blob is refused even when the bundle's copy is right", async () => {
  const d = evidence("honest");
  const r = await verify(original, { ...d, fetchBlob: async () => ({ kind: "ok", bytes: new TextEncoder().encode("other") }) });
  assert.equal(r.verdict, "REFUSED");
  assert.ok(r.findings.every((x) => x.code === "content_hash_mismatch"));
});

test("an unsettled round with payouts recorded is refused", async () => {
  const b = { ...structuredClone(original), finalized: false };
  const r = await verify(b, evidence("honest"));
  assert.ok(r.findings.some((x) => x.code === "payout_mismatch"));
});

test("not a bundle at all is bundle_invalid", async () => {
  for (const x of [null, 3, "x", { format: "viva-bundle-v1" }]) {
    assert.equal((await verify(x, evidence("honest"))).findings[0]!.code, "bundle_invalid");
  }
});

// ── one guard at a time ──
// "self" evidence replays the bundle under test as the Arc and Walrus record, so only the local check under test
// can fire, and each test asserts the exact list of codes.

import { commitment, contentHash, keySeal, settle as realSettle } from "../src/core.js";
import { buildChainPart, IncompleteLogs, RecordMissing as Missing, type ChainReader } from "../src/export-ops.js";
import { keyFromJson } from "../src/exam.js";

function self(b: Bundle): VerifyDeps {
  return {
    pinnedCodeHash: PIN,
    readChain: async () => structuredClone(chainPart(b)),
    codeHash: async () => PIN,
    fetchBlob: async (id) => (Object.hasOwn(b.blobs, id) ? { kind: "ok", bytes: new Uint8Array(Buffer.from(b.blobs[id]!, "base64")) } : { kind: "missing" }),
  };
}
const codes = async (b: Bundle, d: VerifyDeps = self(b)) => (await verify(b, d)).findings.map((f) => f.code);
const clone = () => structuredClone(original);
const dom = (b: Bundle) => ({ chainId: b.chainId, contract: b.contract });

/** Replace entry i's transcript with new bytes, and re-commit so only the transcript content can be wrong. */
function withTranscript(i: number, edit: (t: { model: string; items: { prompt: string; rawOutput: string; canonical: string }[] }) => unknown): Bundle {
  const b = clone();
  const e = b.entries[i]!;
  const o = e.opened!;
  const t = JSON.parse(Buffer.from(b.blobs[o.transcriptBlobId]!, "base64").toString("utf8"));
  const out = edit(t) ?? t;
  const bytes = new TextEncoder().encode(typeof out === "string" ? out : JSON.stringify(out, null, 2) + "\n");
  delete b.blobs[o.transcriptBlobId];
  o.transcriptHash = contentHash(bytes);
  o.transcriptBlobId = `t-${i}`;
  b.blobs[o.transcriptBlobId] = Buffer.from(bytes).toString("base64");
  e.commitment = commitment(dom(b), BigInt(b.roundId), e.entrant, o.salt, o.answers, o.transcriptHash);
  return b;
}

test("self-replay of the real bundle is VERIFIED (the harness itself adds no findings)", async () => {
  assert.deepEqual(await codes(clone()), []);
});

test("guard: a section that doesn't match the terms", async () => {
  const b = clone();
  b.terms.setters[0] = "0x000000000000000000000000000000000000dead";
  assert.deepEqual(await codes(b), ["bundle_invalid"]);
});

test("guard: a key with the wrong number of items", async () => {
  const b = clone();
  b.sections[0]!.opened!.key.pop();
  assert.deepEqual(await codes(b), ["bundle_invalid"]);
});

test("guard: an answer sheet with the wrong number of answers", async () => {
  const b = clone();
  b.entries[0]!.opened!.answers.pop();
  assert.deepEqual(await codes(b), ["bundle_invalid"]);
});

test("guard: result counts that don't match the entries and keys listed", async () => {
  for (const f of [(b: Bundle) => (b.result.entrants += 1), (b: Bundle) => (b.result.revealed -= 1), (b: Bundle) => (b.result.revealedSections = 0)]) {
    const b = clone();
    f(b);
    assert.deepEqual(await codes(b), ["bundle_invalid"]);
  }
});

test("guard: a key with a non-canonical accepted answer, even under a valid seal", async () => {
  const b = clone();
  const s = b.sections[0]!;
  s.opened!.key[1]!.accept = ["b", "B"];
  s.keySeal = keySeal(dom(b), BigInt(b.roundId), 0, s.setter, s.opened!.keySalt, keyFromJson(s.opened!.key));
  assert.deepEqual(await codes(b), ["answer_not_canonical"]);
});

test("guard: the winner count and best score in the result must follow the rules", async () => {
  const b = clone();
  b.result.bestScore = 2;
  assert.deepEqual(await codes(b), ["payout_mismatch"]);
});

test("guard: payouts must add up to what was paid in, even if the payout rules had a bug", async () => {
  const b = clone();
  const leaky: typeof realSettle = (r) => {
    const s = realSettle(r);
    s.owed.set(b.entries[0]!.entrant, s.owed.get(b.entries[0]!.entrant)! + 1n); // pays out one unit more than came in
    return s;
  };
  b.payouts.find((p) => p.account === b.entries[0]!.entrant)!.amount = "1100001";
  assert.deepEqual(await codes(b, { ...self(b), settle: leaky }), ["payout_mismatch"]);
});

test("guard: a transcript whose answers differ from the committed ones", async () => {
  // Raw output and its answer agree with each other, but not with what was committed.
  const b = withTranscript(0, (t) => void Object.assign(t.items[2]!, { rawOutput: "7", canonical: "7" }));
  assert.deepEqual(await codes(b), ["transcript_mismatch"]);
});

test("guard: a transcript whose raw output doesn't give its recorded answer", async () => {
  const b = withTranscript(0, (t) => void (t.items[1]!.rawOutput = "C"));
  assert.deepEqual(await codes(b), ["transcript_mismatch"]);
});

test("guard: a transcript with the wrong number of items", async () => {
  const b = withTranscript(0, (t) => void t.items.pop());
  assert.deepEqual(await codes(b), ["transcript_mismatch"]);
});

test("guard: a transcript that isn't a transcript", async () => {
  const b = withTranscript(0, () => "not json");
  assert.deepEqual(await codes(b), ["content_malformed"]);
});

test("guard: sealed questions that can't be read", async () => {
  const b = clone();
  const s = b.sections[0]!;
  const bytes = new TextEncoder().encode('{"format":"other"}\n');
  delete b.blobs[s.questionsBlobId];
  s.questionsHash = contentHash(bytes);
  s.questionsBlobId = "q-0";
  b.blobs["q-0"] = Buffer.from(bytes).toString("base64");
  assert.deepEqual(await codes(b), ["content_malformed"]);
});

test("a blob ID that names an Object property doesn't crash the verifier", async () => {
  const b = withTranscript(0, () => undefined);
  const o = b.entries[0]!.opened!;
  b.blobs = Object.fromEntries(Object.entries(b.blobs).filter(([k]) => k !== o.transcriptBlobId));
  o.transcriptBlobId = "constructor";
  b.entries[0]!.commitment = commitment(dom(b), BigInt(b.roundId), b.entries[0]!.entrant, o.salt, o.answers, o.transcriptHash);
  const r = await verify(b, { ...self(b), fetchBlob: async () => ({ kind: "unavailable", why: "down" }) });
  assert.equal(r.verdict, "CAN'T CERTIFY");
  assert.deepEqual(r.findings.map((f) => f.code), ["content_unavailable"]);
});

test("half an outage is still an outage: either Arc read failing gives CAN'T CERTIFY and no record check", async () => {
  const down = async () => Promise.reject(new Error("timeout"));
  for (const d of [{ ...evidence("honest"), codeHash: down }, { ...evidence("honest"), readChain: down }]) {
    const r = await verify(original, d);
    assert.equal(r.verdict, "CAN'T CERTIFY");
    assert.ok(!r.checked.includes("bundle equals the Arc record"));
    assert.ok(!r.checked.includes("contract code is the pinned build"));
  }
});

test("a failed check is never also listed as passed", async () => {
  const input = JSON.parse(fs.readFileSync(path.join(OUT, "edited-answer.json"), "utf8"));
  const r = await verify(input, evidence("honest"));
  assert.ok(!r.checked.includes("opened entries match their commitments"));
  assert.ok(!r.checked.includes("scores recomputed"));
  const gone = await verify({ ...original, blobs: {} }, evidence("walrus-down"));
  assert.ok(!gone.checked.includes("stored files match their hashes"));
});

test("a verifier with no pinned build refuses to run rather than guess", async () => {
  await assert.rejects(verify(original, { ...evidence("honest"), pinnedCodeHash: "" as Hex }), /no pinned code hash/);
});

// ── reading the chain ──

function replayReader(over: Partial<ChainReader> = {}): ChainReader {
  const p = chainPart(original);
  const view = { sponsor: p.terms.sponsor, entrants: p.result.entrants, revealed: p.result.revealed, revealedSections: p.result.revealedSections, sealedSections: p.sections.length };
  return {
    chainId: p.chainId,
    contract: p.contract,
    events: async () => [],
    getRound: async () => view as never,
    getSections: async () => [],
    getEntry: async () => ({}) as never,
    claimable: async () => 0n,
    roundCount: async () => 5n,
    ...over,
  };
}

test("no RoundCreated log for a round the contract has: the RPC lost logs, so it's an outage", async () => {
  await assert.rejects(buildChainPart(replayReader(), 1n, 100n, 200n), (e: Error) => e instanceof IncompleteLogs);
});

test("no RoundCreated log for a round past roundCount: the round doesn't exist, a record fact", async () => {
  await assert.rejects(buildChainPart(replayReader(), 9n, 100n, 200n), (e: Error) => e instanceof Missing);
});

test("logs that disagree with the contract's counters are an outage", async () => {
  const created = { eventName: "RoundCreated", blockNumber: 150n, logIndex: 0, transactionHash: `0x${"1".repeat(64)}` as Hex,
    args: { roundId: 1n, sponsor: original.terms.sponsor, prize: 1n, stake: 1n, bond: 1n, setters: [], questionCounts: [], assembleDeadline: 1n, commitDuration: 1, keyDuration: 1, revealDuration: 1 } };
  await assert.rejects(buildChainPart(replayReader({ events: async () => [created] }), 1n, 100n, 200n), /Committed logs returned, but the contract counts 2/);
});

test("a block range too wide to scan is refused before any query", { timeout: 5000 }, async () => {
  let queries = 0;
  const r = replayReader({ events: async () => (queries++, []) });
  await assert.rejects(buildChainPart(r, 1n, 0n, 9_000_000_000_000_000n), /too wide to scan/);
  assert.equal(queries, 0);
});

test("base64 without Buffer matches Buffer, byte for byte", async () => {
  const { fromBase64, toBase64 } = await import("../src/bundle.js");
  const bytes = new Uint8Array(70_000).map((_, i) => (i * 7919) % 256);
  const b64 = Buffer.from(bytes).toString("base64");
  assert.equal(toBase64(bytes), b64);
  assert.deepEqual(fromBase64(b64), bytes);
});
