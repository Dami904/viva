// The round rules with a fake chain and fake storage. Each test names the guard it protects.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, test } from "node:test";
import type { Address, Hex } from "viem";
import { contentHash, KIND_EXACT, type KeyItem } from "../src/core.js";
import type { AuthoredSection } from "../src/exam.js";
import { readState, writeOnce, markState, StateExistsError } from "../src/private-state.js";
import { ENTRANT_GAS_RESERVE } from "../src/gas.js";
import * as ops from "../src/round-ops.js";

const SETTER = { address: "0x00000000000000000000000000000000000000a1" as Address };
const ENTRANT = { address: "0x00000000000000000000000000000000000000e1" as Address };
const ZERO = `0x${"0".repeat(64)}` as Hex;
const exam: AuthoredSection = {
  title: "t",
  questions: [
    { prompt: "pick", type: "exact", accept: ["b"], why: "because" },
    { prompt: "count", type: "numeric", value: "3", why: "three" },
  ],
};

type Call = { fn: string; args: readonly unknown[]; files: string[] };

function fakeWorld() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "viva-round-"));
  const blobs = new Map<string, Uint8Array>();
  const section: ops.SectionView = {
    setter: SETTER.address, questionCount: 2, offset: 0, isSealed: false, keyRevealed: false, bondClaimed: false,
    keySeal: ZERO, questionsHash: ZERO, reasonsHash: ZERO, questionsBlobId: "", reasonsBlobId: "",
  };
  const entry: ops.EntryView = { commitment: ZERO, transcriptHash: ZERO, score: 0, revealed: false, claimed: false, transcriptBlobId: "" };
  const calls: Call[] = [];
  const uploads: string[] = [];
  let saltCounter = 0;
  /** Make the next send fail. "after" = the transaction lands but the client sees an error. */
  let failNext: null | "before" | "after" = null;
  let failEntryRead = false;

  const filesNow = () => (fs.existsSync(path.join(home, "1")) ? fs.readdirSync(path.join(home, "1")).filter((f) => !f.endsWith(".tmp")) : []);
  const apply = (fn: string, args: readonly unknown[]) => {
    if (fn === "sealSection") Object.assign(section, { isSealed: true, keySeal: args[2], questionsHash: args[3], questionsBlobId: args[4], reasonsHash: args[5] });
    if (fn === "commit") entry.commitment = args[1] as Hex;
    if (fn === "revealKey") Object.assign(section, { keyRevealed: true, reasonsBlobId: args[4] });
    if (fn === "reveal") Object.assign(entry, { revealed: true, score: 2, transcriptBlobId: args[4] });
  };

  const deps: ops.RoundDeps<{ address: Address }> = {
    domain: { chainId: 5042002, contract: "0x00000000000000000000000000000000000000cc" },
    home,
    now: async () => 1000n,
    getRound: async () => ({ bond: 5n, stake: 1n } as ops.RoundView),
    getSections: async () => [{ ...section }],
    getEntry: async () => {
      if (failEntryRead && entry.revealed) throw new Error("rpc down");
      return { ...entry };
    },
    claimable: async () => 0n,
    ensureAllowance: async () => {},
    send: async (_who, fn, args) => {
      calls.push({ fn, args, files: filesNow() });
      const mode = failNext;
      failNext = null;
      if (mode === "before") throw new Error("estimate reverted");
      apply(fn, args);
      if (mode === "after") throw new Error("timed out");
      return { transactionHash: `0x${String(calls.length).padStart(64, "0")}` as Hex, logs: [] };
    },
    upload: async (label, bytes) => {
      uploads.push(label);
      const hash = contentHash(bytes);
      blobs.set(hash, bytes);
      return { blobId: hash, hash };
    },
    fetchVerified: async (blobId, expected) => {
      const b = blobs.get(blobId);
      if (!b || contentHash(b) !== expected) throw new Error("bad blob");
      return b;
    },
    randomSalt: () => `0x${String(++saltCounter).padStart(64, "0")}` as Hex,
  };
  return {
    deps, calls, uploads, section, entry, home,
    failNext: (m: "before" | "after") => void (failNext = m),
    failEntryRead: () => void (failEntryRead = true),
    state: <T>(name: string) => readState<T>(path.join(home, "1"), name),
  };
}

const solverFor = (answers: string[]) => {
  let runs = 0;
  return { solver: { model: "m", solve: async () => (runs++, answers) }, runs: () => runs };
};

beforeEach(() => {
  process.env.SEALED_QUIET = "1";
});

// ── private state ──

test("a state file is written once and never overwritten", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "viva-state-"));
  writeOnce(dir, "s.json", { salt: "0x01" });
  assert.throws(() => writeOnce(dir, "s.json", { salt: "0x02" }), StateExistsError);
  assert.deepEqual(readState(dir, "s.json"), { salt: "0x01" });
  assert.deepEqual(fs.readdirSync(dir), ["s.json"], "no temporary files left behind");
});

test("progress can be recorded, but the salt in a state file can't be changed", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "viva-state-"));
  writeOnce(dir, "s.json", { salt: "0x01", status: "prepared" });
  markState(dir, "s.json", { status: "sent", commitTx: "0xab" });
  assert.throws(() => markState(dir, "s.json", { salt: "0x02" }), /refusing to change "salt"/);
  const s = readState<{ salt: string; status: string; commitTx: string }>(dir, "s.json")!;
  assert.deepEqual([s.salt, s.status, s.commitTx], ["0x01", "sent", "0xab"]);
});

test("an unreadable state file is an error, not an empty state", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "viva-state-"));
  fs.writeFileSync(path.join(dir, "s.json"), "{ trunc");
  assert.throws(() => readState(dir, "s.json"), /don't delete it/);
});

// ── setter ──

test("seal: the salt is on disk before the seal is sent", async () => {
  const w = fakeWorld();
  const r = await ops.sealSection(w.deps, SETTER, 1n, exam);
  assert.equal(w.calls.length, 1);
  assert.deepEqual(w.calls[0]!.files, ["section-0.json"]);
  assert.equal(w.state<{ status: string }>("section-0.json")!.status, "sent");
  assert.equal(r.resumed, false);
});

test("seal: after a failure before sending, running again reuses the saved salt", async () => {
  const w = fakeWorld();
  w.failNext("before");
  await assert.rejects(ops.sealSection(w.deps, SETTER, 1n, exam), /estimate reverted/);
  const saved = w.state<{ salt: string; status: string }>("section-0.json")!;
  assert.equal(saved.status, "prepared");
  const r = await ops.sealSection(w.deps, SETTER, 1n, exam);
  assert.equal(r.resumed, true);
  assert.deepEqual(w.calls[1]!.args, w.calls[0]!.args, "the same seal, from the same salt");
  assert.equal(w.state<{ salt: string }>("section-0.json")!.salt, saved.salt);
  assert.equal(w.uploads.length, 1, "the questions are not uploaded again");
});

test("seal: if the seal landed but the client saw an error, running again sends nothing", async () => {
  const w = fakeWorld();
  w.failNext("after");
  await assert.rejects(ops.sealSection(w.deps, SETTER, 1n, exam), /timed out/);
  const r = await ops.sealSection(w.deps, SETTER, 1n, exam);
  assert.equal(r.tx, null);
  assert.equal(w.calls.length, 1);
  assert.equal(w.state<{ status: string }>("section-0.json")!.status, "sent");
});

test("seal: resuming with different questions is refused", async () => {
  const w = fakeWorld();
  w.failNext("before");
  await assert.rejects(ops.sealSection(w.deps, SETTER, 1n, exam));
  const changed = { ...exam, questions: [{ ...exam.questions[0]!, accept: ["c"] }, exam.questions[1]!] };
  await assert.rejects(ops.sealSection(w.deps, SETTER, 1n, changed), /different questions or a different key/);
  assert.equal(w.calls.length, 1);
});

test("seal: a section sealed elsewhere, with no state here, is refused", async () => {
  const w = fakeWorld();
  w.section.isSealed = true;
  await assert.rejects(ops.sealSection(w.deps, SETTER, 1n, exam), /no saved state/);
  assert.equal(w.calls.length, 0);
});

test("open key: a tampered saved key or reasons is caught before anything is uploaded or sent", async () => {
  for (const tamper of ["key", "reasons"] as const) {
    const w = fakeWorld();
    await ops.sealSection(w.deps, SETTER, 1n, exam);
    const file = path.join(w.home, "1", "section-0.json");
    const s = JSON.parse(fs.readFileSync(file, "utf8"));
    if (tamper === "key") s.key[0].accept = ["c"];
    else s.reasons = Buffer.from("forged").toString("base64");
    fs.writeFileSync(file, JSON.stringify(s));
    const before = { calls: w.calls.length, uploads: w.uploads.length };
    await assert.rejects(ops.openKey(w.deps, SETTER, 1n), tamper === "key" ? /does not match what was sealed/ : /reasons do not match/);
    assert.deepEqual({ calls: w.calls.length, uploads: w.uploads.length }, before, tamper);
  }
});

test("open key: publishes the reasons and opens the saved key", async () => {
  const w = fakeWorld();
  await ops.sealSection(w.deps, SETTER, 1n, exam);
  const r = await ops.openKey(w.deps, SETTER, 1n);
  const sent = w.calls.at(-1)!;
  assert.equal(sent.fn, "revealKey");
  assert.deepEqual((sent.args[3] as KeyItem[])[0], { kind: KIND_EXACT, accept: ["b"], value: 0n, tolerance: 0n });
  assert.equal(r.reasonsBlobId, w.section.reasonsBlobId);
  assert.equal((await ops.openKey(w.deps, SETTER, 1n)).tx, null, "a second open sends nothing");
});

// ── entrant ──

test("enter: answers are saved before the commit is sent; a retry reuses them without solving again", async () => {
  const w = fakeWorld();
  await ops.sealSection(w.deps, SETTER, 1n, exam);
  const s = solverFor(["B", "3"]);
  w.failNext("before");
  await assert.rejects(ops.enter(w.deps, ENTRANT, 1n, s.solver));
  assert.ok(w.state("entry-" + ENTRANT.address.toLowerCase() + ".json"));
  const r = await ops.enter(w.deps, ENTRANT, 1n, s.solver);
  assert.equal(s.runs(), 1, "the solver ran once");
  assert.deepEqual(r.answers, ["b", "3"]);
  const commits = w.calls.filter((c) => c.fn === "commit");
  assert.equal(commits.length, 2);
  assert.ok(commits[1]!.files.includes(`entry-${ENTRANT.address.toLowerCase()}.json`));
  assert.equal(commits[0]!.args[1], commits[1]!.args[1], "the same commitment");
});

test("enter: a wallet that can't cover the stake plus gas is told how much it holds and needs, and nothing is sent", async () => {
  const w = fakeWorld();
  await ops.sealSection(w.deps, SETTER, 1n, exam);
  let balance = 50_000n;
  let approvals = 0;
  w.deps.getRound = async () => ({ bond: 5n, stake: 100_000n }) as ops.RoundView;
  w.deps.balance = async () => balance;
  w.deps.ensureAllowance = async () => void approvals++;
  const s = solverFor(["b", "3"]);
  const sends = w.calls.length;
  await assert.rejects(ops.enter(w.deps, ENTRANT, 1n, s.solver), (e: Error) => /holds 0\.05 USDC/.test(e.message) && /needs 0\.12 USDC/.test(e.message) && /gas/.test(e.message));
  assert.equal(w.calls.length, sends, "nothing sent");
  assert.equal(approvals, 0, "not even the approve");
  assert.ok(w.state("entry-" + ENTRANT.address.toLowerCase() + ".json"), "the answers are saved, so a retry doesn't solve again");
  balance = 100_000n + ENTRANT_GAS_RESERVE - 1n; // a hair short of the stake plus the gas reserve
  await assert.rejects(ops.enter(w.deps, ENTRANT, 1n, s.solver), /holds 0\.119999 USDC/);
  assert.equal(approvals, 0);
  balance = 100_000n + ENTRANT_GAS_RESERVE;
  assert.ok((await ops.enter(w.deps, ENTRANT, 1n, s.solver)).tx);
  assert.equal(s.runs(), 1);
});

test("enter: if the commit landed but the client saw an error, running again sends nothing", async () => {
  const w = fakeWorld();
  await ops.sealSection(w.deps, SETTER, 1n, exam);
  w.failNext("after");
  await assert.rejects(ops.enter(w.deps, ENTRANT, 1n, solverFor(["b", "3"]).solver));
  const sends = w.calls.length;
  assert.equal((await ops.enter(w.deps, ENTRANT, 1n, solverFor(["b", "3"]).solver)).tx, null);
  assert.equal(w.calls.length, sends);
});

test("enter: an on-chain commitment that isn't the saved one is refused", async () => {
  const w = fakeWorld();
  await ops.sealSection(w.deps, SETTER, 1n, exam);
  w.failNext("before");
  await assert.rejects(ops.enter(w.deps, ENTRANT, 1n, solverFor(["b", "3"]).solver));
  w.entry.commitment = `0x${"77".repeat(32)}`;
  await assert.rejects(ops.enter(w.deps, ENTRANT, 1n, solverFor(["b", "3"]).solver), /something other than the entry saved here/);
});

test("open entry: a failed score read after a successful reveal is not reported as a failure", async () => {
  const w = fakeWorld();
  await ops.sealSection(w.deps, SETTER, 1n, exam);
  await ops.enter(w.deps, ENTRANT, 1n, solverFor(["b", "3"]).solver);
  w.failEntryRead();
  const r = await ops.openEntry(w.deps, ENTRANT, 1n);
  assert.ok(r.tx);
  assert.equal(r.score, null);
  assert.equal(w.entry.revealed, true);
});

test("seal: a saved state whose seal differs from the one on-chain is refused, and nothing is sent", async () => {
  const w = fakeWorld();
  w.failNext("before");
  await assert.rejects(ops.sealSection(w.deps, SETTER, 1n, exam));
  w.section.isSealed = true;
  w.section.keySeal = `0x${"99".repeat(32)}`;
  await assert.rejects(ops.sealSection(w.deps, SETTER, 1n, exam), /different seal/);
  assert.equal(w.calls.length, 1);
  assert.equal(w.state<{ status: string }>("section-0.json")!.status, "prepared");
});

test("open entry: a tampered saved transcript is caught before anything is uploaded or sent", async () => {
  const w = fakeWorld();
  await ops.sealSection(w.deps, SETTER, 1n, exam);
  await ops.enter(w.deps, ENTRANT, 1n, solverFor(["b", "3"]).solver);
  const file = path.join(w.home, "1", `entry-${ENTRANT.address.toLowerCase()}.json`);
  const s = JSON.parse(fs.readFileSync(file, "utf8"));
  s.transcript = Buffer.from("rewritten").toString("base64");
  fs.writeFileSync(file, JSON.stringify(s));
  const before = { calls: w.calls.length, uploads: w.uploads.length };
  await assert.rejects(ops.openEntry(w.deps, ENTRANT, 1n), /saved transcript does not match/);
  assert.deepEqual({ calls: w.calls.length, uploads: w.uploads.length }, before);
});
