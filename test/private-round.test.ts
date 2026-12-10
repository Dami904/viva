// A whole private round with a fake chain and fake storage, but real post-quantum encryption. Each test names the
// rule it protects.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, test } from "node:test";
import { keccak256, type Address, type Hex } from "viem";
import type { BlobResult } from "../src/blob.js";
import type { AuthoredSection } from "../src/exam.js";
import { pqKeyPair, publicKeyHash } from "../src/pq.js";
import * as ops from "../src/private-round-ops.js";
import { lamportKeys, lamportSign } from "../src/lamport.js";

const SETTER = { address: "0x00000000000000000000000000000000000000a1" as Address };
const ALICE = { address: "0x00000000000000000000000000000000000000e1" as Address };
const BOB = { address: "0x00000000000000000000000000000000000000e2" as Address };
const ZERO = `0x${"0".repeat(64)}` as Hex;
const exam: AuthoredSection = {
  title: "t",
  questions: [
    { prompt: "pick", type: "exact", accept: ["b"], why: "because" },
    { prompt: "count", type: "numeric", value: "3", why: "three" },
  ],
};
const committee = [1, 2, 3].map((i) => pqKeyPair(new Uint8Array(64).fill(i)));

beforeEach(() => {
  process.env.SEALED_QUIET = "1";
});

function world(opts: { badCommitteeKey?: boolean } = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "viva-private-"));
  const blobs = new Map<string, Uint8Array>();
  const sent: { fn: string; args: readonly unknown[] }[] = [];
  let outage = false;
  let nextBlob = 0;
  let clock = 150n; // inside the result window by default
  let failNext = false;
  const round = { sponsor: SETTER.address, stake: 1n, bond: 5n, cancelled: false, finalized: false, openDeadline: 100n, resultDeadline: 200n };
  const section: ops.PrivateSectionView = {
    setter: SETTER.address, questionCount: 2, isSealed: false, keyPosted: false, keySeal: ZERO, questionsHash: ZERO,
    questionsEnvelopeHash: ZERO, questionsBlobId: "", keyEnvelopeHash: ZERO, keyBlobId: "",
  };
  const entrants = new Map<string, ops.PrivateEntrantView>();
  const announced = new Map<string, Uint8Array>();
  const order: Address[] = [];
  const entrant = (a: Address): ops.PrivateEntrantView =>
    entrants.get(a.toLowerCase()) ?? { index: 0, openingPosted: false, publicKeyHash: ZERO, commitment: ZERO, openingEnvelopeHash: ZERO, openingBlobId: "" };

  const apply = (who: Address, fn: string, args: readonly unknown[]) => {
    const a = who.toLowerCase();
    if (fn === "register") {
      const pk = Buffer.from((args[1] as string).slice(2), "hex");
      order.push(who);
      announced.set(a, new Uint8Array(pk));
      entrants.set(a, { ...entrant(who), index: order.length, publicKeyHash: keccak256(pk) });
    }
    if (fn === "sealSection") Object.assign(section, { isSealed: true, keySeal: args[2], questionsHash: args[3], questionsEnvelopeHash: args[4], questionsBlobId: args[5] });
    if (fn === "commit") entrants.set(a, { ...entrant(who), commitment: args[1] as Hex });
    if (fn === "postOpening") entrants.set(a, { ...entrant(who), openingPosted: true, openingEnvelopeHash: args[1] as Hex, openingBlobId: args[2] as string });
    if (fn === "postKey") Object.assign(section, { keyPosted: true, keyEnvelopeHash: args[2], keyBlobId: args[3] });
  };

  const kemKeys = committee.map((k) => k.publicKey);
  const deps: ops.PrivateDeps<{ address: Address }> = {
    domain: { chainId: 5042002, contract: "0x00000000000000000000000000000000000000cc" },
    home,
    getRound: async () => ({ ...round }),
    now: async () => clock,
    getSections: async () => [{ ...section }],
    getEntrant: async (_r, a) => ({ ...entrant(a) }),
    getEntrants: async () => [...order],
    registeredKeys: async () => new Map(announced),
    committeeKemHashes: async () => kemKeys.map((k) => publicKeyHash(k)),
    committeeKemKeys: async () => (opts.badCommitteeKey ? [pqKeyPair(new Uint8Array(64).fill(99)).publicKey, ...kemKeys.slice(1)] : kemKeys),
    ensureAllowance: async () => {},
    send: async (who, fn, args) => {
      sent.push({ fn, args });
      if (failNext) {
        failNext = false;
        throw new Error("estimate reverted");
      }
      apply(who.address, fn, args);
      return { transactionHash: `0x${String(sent.length).padStart(64, "0")}` as Hex };
    },
    upload: async (_label, bytes) => {
      const blobId = `blob-${++nextBlob}`;
      blobs.set(blobId, bytes);
      return { blobId, hash: keccak256(bytes) };
    },
    fetchBlob: async (id): Promise<BlobResult> => {
      if (outage) return { kind: "unavailable", why: "down" };
      const b = blobs.get(id);
      return b ? { kind: "ok", bytes: b } : { kind: "missing" };
    },
  };
  return {
    deps, sent, section, blobs, home, announced,
    outage: (on: boolean) => void (outage = on),
    at: (t: bigint) => void (clock = t),
    failNextSend: () => void (failNext = true),
    round,
    entrantsMap: entrants,
    files: () => fs.readdirSync(path.join(home, "private-1")),
  };
}

const solver = (answers: string[]) => ({ model: "m", solve: async () => answers });

async function throughOpenings(w: ReturnType<typeof world>) {
  await ops.register(w.deps, ALICE, 1n);
  await ops.register(w.deps, BOB, 1n);
  await ops.sealSection(w.deps, SETTER, 1n, exam);
  await ops.enter(w.deps, ALICE, 1n, solver(["b", "3"]));
  await ops.enter(w.deps, BOB, 1n, solver(["c", "3"]));
  await ops.postKey(w.deps, SETTER, 1n);
  await ops.postOpening(w.deps, ALICE, 1n);
  await ops.postOpening(w.deps, BOB, 1n);
}

test("register: the ML-KEM seed is saved before the transaction, and a rerun doesn't register twice", async () => {
  const w = world();
  let filesAtSend: string[] = [];
  const send = w.deps.send;
  w.deps.send = async (who, fn, args) => ((filesAtSend = w.files()), send(who, fn, args));
  const first = await ops.register(w.deps, ALICE, 1n);
  assert.ok(filesAtSend.some((f) => f.startsWith("kem-")), "seed on disk before register is sent");
  const again = await ops.register(w.deps, ALICE, 1n);
  assert.equal(again.tx, null);
  assert.equal(again.publicKeyHash, first.publicKeyHash);
  assert.equal(w.sent.filter((s) => s.fn === "register").length, 1);
});

test("a full round: entrants read the questions, the committee scores the openings", async () => {
  const w = world();
  await throughOpenings(w);
  for (let m = 0; m < 3; m++) {
    const r = await ops.scoreRound(w.deps as ops.PrivateDeps<never>, 1n, m, committee[m]!);
    assert.deepEqual(r.scores, [2, 1]);
    assert.equal(r.keyOkBits, "1");
    assert.equal(r.openedOkBits, "3");
    assert.deepEqual(r.refused, []);
  }
});

test("no plaintext question, answer or key reaches storage", async () => {
  const w = world();
  await throughOpenings(w);
  const all = [...w.blobs.values()].map((b) => new TextDecoder().decode(b)).join("\n");
  for (const secret of ["pick", "count", "because", "\"b\"", "\"c\""]) assert.ok(!all.includes(secret), secret);
});

test("only the committee and registered entrants can read the questions", async () => {
  const w = world();
  await ops.register(w.deps, ALICE, 1n);
  await ops.sealSection(w.deps, SETTER, 1n, exam);
  const d = w.deps as ops.PrivateDeps<never>;
  assert.equal((await ops.readQuestions(d, 1n, ops.committeeId(0), committee[0]!.secretKey)).length, 2);
  const stranger = pqKeyPair(new Uint8Array(64).fill(77));
  await assert.rejects(ops.readQuestions(d, 1n, BOB.address.toLowerCase(), stranger.secretKey), /not_a_recipient|not a recipient/i);
});

test("a committee key that doesn't match the hash on Arc is refused before anything is encrypted to it", async () => {
  const w = world({ badCommitteeKey: true });
  await ops.register(w.deps, ALICE, 1n);
  await assert.rejects(ops.sealSection(w.deps, SETTER, 1n, exam), /committee member 0's announced key does not match/);
  assert.equal(w.blobs.size, 0, "nothing uploaded");
});

test("one registrant's junk key doesn't stop the section being sealed; only they are left out", async () => {
  const w = world();
  await ops.register(w.deps, ALICE, 1n);
  const junk = new Uint8Array(1184).fill(0xff);
  await w.deps.send(BOB, "register", [1n, `0x${Buffer.from(junk).toString("hex")}`, ""]);
  const r = await ops.sealSection(w.deps, SETTER, 1n, exam);
  assert.equal(r.recipients, 1 + 3);
});

test("a setter who sends a different copy than the one sealed is caught by the reader", async () => {
  const w = world();
  await ops.register(w.deps, ALICE, 1n);
  await ops.sealSection(w.deps, SETTER, 1n, exam);
  w.section.questionsHash = keccak256(new Uint8Array([1])); // Arc says the sealed questions were something else
  await assert.rejects(ops.enter(w.deps, ALICE, 1n, solver(["b", "3"])), /not the ones the setter sealed/);
});

test("scoring: a bogus or missing opening is refused, not fatal; an outage stops scoring", async () => {
  const w = world();
  await throughOpenings(w);
  const d = w.deps as ops.PrivateDeps<never>;
  w.blobs.delete([...w.blobs.keys()].at(-1)!); // Bob's opening vanishes
  const r = await ops.scoreRound(d, 1n, 0, committee[0]!);
  assert.deepEqual(r.scores, [2, 0]);
  assert.equal(r.openedOkBits, "1");
  assert.equal(r.refused.length, 1);
  w.outage(true);
  await assert.rejects(ops.scoreRound(d, 1n, 0, committee[0]!), ops.StorageUnavailableError);
});

test("scoring: an opening that doesn't open its commitment is refused", async () => {
  const w = world();
  await throughOpenings(w);
  const bob = [...w.blobs.entries()].at(-1)!;
  // Bob's on-chain commitment no longer matches what he opened
  const d = w.deps as ops.PrivateDeps<never>;
  const getEntrant = d.getEntrant;
  d.getEntrant = async (r, a) => {
    const e = await getEntrant(r, a);
    return a === BOB.address ? { ...e, commitment: keccak256(bob[1]) } : e;
  };
  const r = await ops.scoreRound(d, 1n, 0, committee[0]!);
  assert.deepEqual(r.scores, [2, 0]);
  assert.match(r.refused[0]!, /does not open the commitment/);
});

test("every committee member computes the same digest, so their signatures combine", async () => {
  const w = world();
  await throughOpenings(w);
  const d = w.deps as ops.PrivateDeps<never>;
  const digests = await Promise.all([0, 1, 2].map((m) => ops.scoreRound(d, 1n, m, committee[m]!).then((r) => r.digest)));
  assert.equal(new Set(digests).size, 1);
});

test("envelopes are bound to their place: a question envelope can't be passed off as a key opening", async () => {
  const w = world();
  await throughOpenings(w);
  // point the key at the questions envelope (which the committee can open, but under a different context)
  w.section.keyBlobId = w.section.questionsBlobId;
  w.section.keyEnvelopeHash = w.section.questionsEnvelopeHash;
  const r = await ops.scoreRound(w.deps as ops.PrivateDeps<never>, 1n, 0, committee[0]!);
  assert.equal(r.keyOkBits, "0");
  assert.match(r.refused[0]!, /could not be opened/);
});

// ── create and submit ──


const lk = [1, 2, 3].map((i) => lamportKeys(`0x${String(i).repeat(64)}` as Hex, `0x${"00".repeat(31)}01` as Hex));
const params = (over: Partial<ops.CreatePrivateParams> = {}): ops.CreatePrivateParams => ({
  prize: 10n, stake: 1n, bond: 2n, setters: [SETTER.address], questionCounts: [2],
  committee: committee.map((k, i) => ({ commitment: lk[i]!.commitment, kemPublicKey: k.publicKey })),
  registerSeconds: 60, sealSeconds: 60, commitSeconds: 60, openSeconds: 60, resultSeconds: 60, ...over,
});

test("createArgs: deadlines follow from now, and the smallest majority is the default threshold", () => {
  const args = ops.createArgs(params(), 1000n);
  assert.deepEqual(args[8], [1060n, 1120n, 1180n, 1240n, 1300n]);
  assert.equal(args[7], 2);
  assert.equal((args[6] as Hex[]).length, 3);
});

test("createArgs: a mistake is caught before it costs gas", () => {
  assert.throws(() => ops.createArgs(params({ threshold: 1 }), 0n), /strict majority/);
  assert.throws(() => ops.createArgs(params({ committee: [] }), 0n), /needs a committee/);
  const junk = params();
  junk.committee[1] = { ...junk.committee[1]!, kemPublicKey: new Uint8Array(1184).fill(0xff) };
  assert.throws(() => ops.createArgs(junk, 0n), /member 1's encryption key/);
  const dup = params();
  dup.committee[2] = { ...dup.committee[2]!, commitment: dup.committee[0]!.commitment };
  assert.throws(() => ops.createArgs(dup, 0n), /share a signing key/);
  assert.throws(() => ops.createArgs(params({ openSeconds: 0 }), 0n), /positive/);
});

async function scored() {
  const w = world();
  await throughOpenings(w);
  const r = await ops.scoreRound(w.deps as ops.PrivateDeps<never>, 1n, 0, committee[0]!);
  const d = Object.assign(w.deps, { getCommittee: async () => lk.map((k) => k.commitment), threshold: async () => 2 });
  const sig = (m: number, digest = r.digest): ops.MemberSignature => ({ roundId: "1", member: m, digest, ...lamportSign(lk[m]!, digest) });
  return { w, r, d, sig };
}

test("submitResult: a majority of valid signatures is sent, in member order", async () => {
  const { w, r, d, sig } = await scored();
  await ops.submitResult(d, SETTER, 1n, r, [sig(2), sig(0)]);
  const sent = w.sent.at(-1)!;
  assert.equal(sent.fn, "submitResult");
  assert.deepEqual(sent.args[4], [0, 2]);
});

test("submitResult: too few, duplicate, forged or mismatched signatures are refused before sending", async () => {
  const { w, r, d, sig } = await scored();
  const before = w.sent.length;
  await assert.rejects(ops.submitResult(d, SETTER, 1n, r, [sig(0)]), /needs 2/);
  await assert.rejects(ops.submitResult(d, SETTER, 1n, r, [sig(0), sig(0)]), /signed twice/);
  const forged = { ...sig(1), revealed: sig(0).revealed };
  await assert.rejects(ops.submitResult(d, SETTER, 1n, r, [sig(0), forged]), /does not verify/);
  await assert.rejects(ops.submitResult(d, SETTER, 1n, { ...r, scores: [0, 2] }, [sig(0), sig(1)]), /digest does not match/);
  await assert.rejects(ops.submitResult(d, SETTER, 1n, r, [sig(0), sig(1, `0x${"ab".repeat(32)}`)]), /different result/);
  await assert.rejects(ops.submitResult(d, SETTER, 1n, r, [sig(0), { ...sig(1), member: 7 }]), /no committee member 7/);
  assert.equal(w.sent.length, before, "nothing sent");
});


// ── guards added after the second reliability audit ──

test("scoring is refused outside the result window, and on a cancelled or finalised round", async () => {
  const w = world();
  await throughOpenings(w);
  const d = w.deps as ops.PrivateDeps<never>;
  for (const t of [99n, 200n, 10_000n]) {
    w.at(t);
    await assert.rejects(ops.scoreRound(d, 1n, 0, committee[0]!), /result window/, String(t));
  }
  w.at(150n);
  w.round.cancelled = true;
  await assert.rejects(ops.scoreRound(d, 1n, 0, committee[0]!), /cancelled/);
  w.round.cancelled = false;
  w.round.finalized = true;
  await assert.rejects(ops.scoreRound(d, 1n, 0, committee[0]!), /already has a result/);
});

test("a member whose encryption key isn't the one on Arc for their seat is refused before scoring", async () => {
  const w = world();
  await throughOpenings(w);
  await assert.rejects(ops.scoreRound(w.deps as ops.PrivateDeps<never>, 1n, 0, committee[1]!), /your encryption key is not the one Arc holds for member 0/);
});

test("seal: a failed send is finished by a rerun with the same salt, and nothing is uploaded twice", async () => {
  const w = world();
  await ops.register(w.deps, ALICE, 1n);
  w.failNextSend();
  await assert.rejects(ops.sealSection(w.deps, SETTER, 1n, exam), /estimate reverted/);
  const saved = JSON.parse(fs.readFileSync(path.join(w.home, "private-1", "section-0.json"), "utf8")) as { salt: Hex };
  const uploads = w.blobs.size;
  await ops.sealSection(w.deps, SETTER, 1n, exam);
  assert.equal(w.blobs.size, uploads, "no second upload");
  const again = JSON.parse(fs.readFileSync(path.join(w.home, "private-1", "section-0.json"), "utf8")) as { salt: Hex };
  assert.equal(again.salt, saved.salt);
  assert.equal(w.files().filter((f) => f.startsWith("section-")).length, 1);
});

test("seal: rerunning with different questions is refused", async () => {
  const w = world();
  await ops.register(w.deps, ALICE, 1n);
  w.failNextSend();
  await assert.rejects(ops.sealSection(w.deps, SETTER, 1n, exam));
  const other = { ...exam, questions: [exam.questions[0]!, { ...exam.questions[1]!, value: "4" }] } as AuthoredSection;
  await assert.rejects(ops.sealSection(w.deps, SETTER, 1n, other), /prepared for different questions/);
});

test("enter: a failed commit is finished by a rerun with the same sheet; the solver isn't asked again", async () => {
  const w = world();
  await ops.register(w.deps, ALICE, 1n);
  await ops.sealSection(w.deps, SETTER, 1n, exam);
  let runs = 0;
  const s = { model: "m", solve: async () => (runs++, ["b", "3"]) };
  w.failNextSend();
  await assert.rejects(ops.enter(w.deps, ALICE, 1n, s));
  const r = await ops.enter(w.deps, ALICE, 1n, s);
  assert.equal(runs, 1);
  assert.notEqual(r.tx, null);
});

test("enter: an on-chain commitment that isn't the saved sheet is refused", async () => {
  const w = world();
  await ops.register(w.deps, ALICE, 1n);
  await ops.sealSection(w.deps, SETTER, 1n, exam);
  w.failNextSend();
  await assert.rejects(ops.enter(w.deps, ALICE, 1n, solver(["b", "3"])));
  const e = w.entrantsMap.get(ALICE.address.toLowerCase())!;
  w.entrantsMap.set(ALICE.address.toLowerCase(), { ...e, commitment: `0x${"77".repeat(32)}` });
  await assert.rejects(ops.enter(w.deps, ALICE, 1n, solver(["b", "3"])), /already committed to something other/);
});

test("post-key and open refuse saved state that doesn't match Arc", async () => {
  const w = world();
  await ops.register(w.deps, ALICE, 1n);
  await ops.sealSection(w.deps, SETTER, 1n, exam);
  await ops.enter(w.deps, ALICE, 1n, solver(["b", "3"]));
  w.section.keySeal = `0x${"66".repeat(32)}`;
  await assert.rejects(ops.postKey(w.deps, SETTER, 1n), /does not match what was sealed/);
  const e = w.entrantsMap.get(ALICE.address.toLowerCase())!;
  w.entrantsMap.set(ALICE.address.toLowerCase(), { ...e, commitment: `0x${"55".repeat(32)}` });
  await assert.rejects(ops.postOpening(w.deps, ALICE, 1n), /does not match the commitment/);
});
