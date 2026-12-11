// The sending and reconciling rules, with the chain replaced by stubs. Each test names the guard it protects:
// delete that guard in src/tx.ts and the test fails.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, test } from "node:test";
import { planDeploy, retiredFrom, retiredPinsFrom } from "../src/deploy-plan.js";
import { createRecord, OpenRecordError, readJournal, SETTLE_AFTER_MS, updateRecord, type JournalRecord } from "../src/journal.js";
import {
  abandonWith,
  ARC_TESTNET_CHAIN_ID,
  assertChainId,
  DefinitiveFailure,
  floorFees,
  MIN_FEE_PER_GAS,
  rebroadcastWith,
  reconcileWith,
  runTx,
  SEND_ONCE_TRANSPORT,
  UnknownOutcome,
  type ReconcileDeps,
  type TxDeps,
} from "../src/tx.js";

beforeEach(() => {
  process.env.SEALED_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "sealed-tx-"));
  process.env.SEALED_QUIET = "1";
});

type R = { status: "success" | "reverted"; blockNumber: bigint; contractAddress?: string | null };
const HASH = "0xabc" as const;
const info = { action: "commit", from: "0xF00", to: "0xBA5" };
const only = () => {
  const all = readJournal();
  assert.equal(all.length, 1);
  return all[0]!;
};

function deps(over: Partial<TxDeps<R>> = {}): TxDeps<R> & { calls: string[] } {
  const calls: string[] = [];
  const base: TxDeps<R> = {
    getChainId: async () => ARC_TESTNET_CHAIN_ID,
    sign: async () => ({ serialized: "0x01", hash: HASH, nonce: 4 }),
    sendRaw: async () => {},
    waitForReceipt: async () => ({ status: "success", blockNumber: 12n }),
  };
  const merged = { ...base, ...over };
  return {
    calls,
    getChainId: () => (calls.push("chainId"), merged.getChainId()),
    sign: () => (calls.push("sign"), merged.sign()),
    sendRaw: (s) => (calls.push("send"), merged.sendRaw(s)),
    waitForReceipt: (h) => (calls.push("wait"), merged.waitForReceipt(h)),
  };
}

test("the hash and nonce are on disk before the transaction is sent", async () => {
  let seenAtSend: unknown;
  await runTx(deps({ sendRaw: async () => void (seenAtSend = structuredClone(only())) }), info);
  assert.deepEqual(
    { status: (seenAtSend as { status: string }).status, hash: (seenAtSend as { hash: string }).hash, nonce: (seenAtSend as { nonce: number }).nonce },
    { status: "SENT", hash: HASH, nonce: 4 },
  );
  assert.equal(only().status, "CONFIRMED");
  assert.equal(only().blockNumber, 12);
});

test("the wrong chain is refused before anything is signed or sent", async () => {
  const d = deps({ getChainId: async () => 1 });
  await assert.rejects(runTx(d, info), DefinitiveFailure);
  assert.deepEqual(d.calls, ["chainId"]);
  assert.equal(only().status, "FAILED");
  assert.throws(() => assertChainId(5042), /only signs for chain 5042002/); // Arc mainnet's id is not accepted either
  assertChainId(ARC_TESTNET_CHAIN_ID);
});

test("a revert while estimating is a definitive failure and nothing is sent", async () => {
  const d = deps({ sign: async () => Promise.reject(new Error("execution reverted: WrongPhase")) });
  await assert.rejects(runTx(d, info), /WrongPhase/);
  assert.equal(d.calls.includes("send"), false);
  assert.equal(only().status, "FAILED");
});

test("an error on send is UNKNOWN, keeps the hash, and is sent exactly once", async () => {
  const d = deps({ sendRaw: async () => Promise.reject(new Error("socket hang up")) });
  await assert.rejects(runTx(d, info), UnknownOutcome);
  assert.equal(d.calls.filter((c) => c === "send").length, 1);
  assert.equal(only().status, "UNKNOWN");
  assert.equal(only().hash, HASH);
});

test("no receipt in time is UNKNOWN, not FAILED", async () => {
  await assert.rejects(runTx(deps({ waitForReceipt: async () => Promise.reject(new Error("timed out")) }), info), UnknownOutcome);
  assert.equal(only().status, "UNKNOWN");
  assert.equal(only().hash, HASH);
});

test("a reverted receipt is FAILED", async () => {
  await assert.rejects(runTx(deps({ waitForReceipt: async () => ({ status: "reverted", blockNumber: 5n }) }), info), DefinitiveFailure);
  assert.equal(only().status, "FAILED");
});

test("a deployment's contract address is saved with the record", async () => {
  await runTx(deps({ waitForReceipt: async () => ({ status: "success", blockNumber: 5n, contractAddress: "0xc0de" }) }), info);
  assert.equal(only().contractAddress, "0xc0de");
});

test("after an unknown outcome the same wallet can't send again until it is reconciled", async () => {
  await assert.rejects(runTx(deps({ sendRaw: async () => Promise.reject(new Error("lost")) }), info), UnknownOutcome);
  const second = deps();
  await assert.rejects(runTx(second, info), OpenRecordError);
  assert.deepEqual(second.calls, [], "the second attempt never reaches the chain");
  assert.equal(readJournal().length, 1);
});

test("fees never go under Arc's 20 gwei floor", () => {
  assert.equal(MIN_FEE_PER_GAS, 20_000_000_000n);
  assert.deepEqual(floorFees({ maxFeePerGas: 1n, maxPriorityFeePerGas: 1n }), { maxFeePerGas: MIN_FEE_PER_GAS, maxPriorityFeePerGas: 1n });
  assert.deepEqual(floorFees({ maxFeePerGas: 0n, maxPriorityFeePerGas: 0n }).maxFeePerGas, MIN_FEE_PER_GAS);
  const high = floorFees({ maxFeePerGas: 50_000_000_000n, maxPriorityFeePerGas: 60_000_000_000n });
  assert.deepEqual(high, { maxFeePerGas: 50_000_000_000n, maxPriorityFeePerGas: 50_000_000_000n });
});

// ── reconcile ──

function open(status: "SENT" | "UNKNOWN" = "UNKNOWN") {
  createRecord({ id: "r", action: "commit", from: "0xF00", to: "0xBA5" });
  updateRecord("r", { status, hash: HASH, nonce: 4 });
}
const later = () => Date.now() + SETTLE_AFTER_MS + 1_000;
const rdeps = (over: Partial<ReconcileDeps>): ReconcileDeps => ({
  getChainId: async () => ARC_TESTNET_CHAIN_ID,
  getNonce: async () => 4,
  getReceipt: async () => null,
  ...over,
});

test("reconcile: a receipt confirms an unknown record", async () => {
  open();
  const [r] = await reconcileWith(rdeps({ getReceipt: async () => ({ status: "success", blockNumber: 30, contractAddress: "0xc0de" }) }));
  assert.equal(r!.status, "CONFIRMED");
  assert.equal(r!.contractAddress, "0xc0de");
});

test("reconcile: an RPC outage is rethrown and the record is left exactly as it was", async () => {
  open();
  const before = only();
  await assert.rejects(reconcileWith(rdeps({ getReceipt: async () => Promise.reject(new Error("503")) })), /503/);
  await assert.rejects(reconcileWith(rdeps({ getNonce: async () => Promise.reject(new Error("503")) })), /503/);
  assert.deepEqual(only(), before);
});

test("reconcile: refuses to judge records against the wrong chain", async () => {
  open();
  await assert.rejects(reconcileWith(rdeps({ getChainId: async () => 1, getNonce: async () => 99 }), later()), /chain 1/);
  assert.equal(only().status, "UNKNOWN");
});

test("reconcile: the nonce is read before the receipt", async () => {
  open();
  const order: string[] = [];
  await reconcileWith(rdeps({ getNonce: async () => (order.push("nonce"), 4), getReceipt: async () => (order.push("receipt"), null) }));
  assert.deepEqual(order, ["nonce", "receipt"]);
});

test("reconcile: a transaction whose receipt shows up on the second look is CONFIRMED, not FAILED", async () => {
  open();
  let looks = 0;
  const [r] = await reconcileWith(
    rdeps({ getNonce: async () => 5, getReceipt: async () => (++looks === 1 ? null : { status: "success", blockNumber: 31 }) }),
    later(),
  );
  assert.equal(looks, 2);
  assert.equal(r!.status, "CONFIRMED");
});

test("reconcile: nonce used and still no receipt is FAILED only for an old record", async () => {
  open();
  const young = await reconcileWith(rdeps({ getNonce: async () => 5 }));
  assert.equal(young[0]!.status, "UNKNOWN");
  const old = await reconcileWith(rdeps({ getNonce: async () => 5 }), later());
  assert.equal(old[0]!.status, "FAILED");
});

test("reconcile: a record another process is still signing is not declared failed", async () => {
  createRecord({ id: "p", action: "commit", from: "0xF00", to: "0xBA5" });
  const [r] = await reconcileWith(rdeps({}));
  assert.equal(r!.status, "PENDING");
  const [r2] = await reconcileWith(rdeps({}), later());
  assert.equal(r2!.status, "FAILED");
});

test("reconcile: a verdict from an older read never overwrites what the sender has since recorded", async () => {
  open("SENT");
  const [r] = await reconcileWith(
    rdeps({
      getReceipt: async () => {
        updateRecord("r", { status: "CONFIRMED", blockNumber: 40 }); // the sending process settles it meanwhile
        return null;
      },
    }),
  );
  assert.equal(r!.status, "CONFIRMED");
  assert.equal(only().status, "CONFIRMED");
  assert.equal(only().blockNumber, 40);
});

// ── after the send, the journal is not allowed to change the outcome ──

const breakJournal = () => fs.writeFileSync(path.join(process.env.SEALED_HOME!, "journal.json"), "{ not json");

test("a confirmed transaction still returns its receipt when the journal can't be written afterwards", async () => {
  const receipt = await runTx(deps({ waitForReceipt: async () => (breakJournal(), { status: "success", blockNumber: 9n }) }), info);
  assert.equal(receipt.status, "success");
});

test("a timeout is still reported as an unknown outcome when the journal can't be written afterwards", async () => {
  const d = deps({ waitForReceipt: async () => (breakJournal(), Promise.reject(new Error("timed out"))) });
  await assert.rejects(runTx(d, info), UnknownOutcome);
});

test("the client that submits transactions never retries", () => {
  assert.equal(SEND_ONCE_TRANSPORT.retryCount, 0);
});

// ── stuck records ──

test("the signed bytes are saved, and rebroadcast re-sends exactly those bytes", async () => {
  await assert.rejects(runTx(deps({ sendRaw: async () => Promise.reject(new Error("lost")) }), info), UnknownOutcome);
  const rec = only();
  assert.equal(rec.serialized, "0x01");
  const sent: string[] = [];
  await rebroadcastWith({ getChainId: async () => ARC_TESTNET_CHAIN_ID, sendRaw: async (s) => void sent.push(s) }, rec.id);
  assert.deepEqual(sent, ["0x01"]);
  assert.equal(only().status, "UNKNOWN", "rebroadcast decides nothing; reconcile does");
  await rebroadcastWith({ getChainId: async () => ARC_TESTNET_CHAIN_ID, sendRaw: async () => Promise.reject(new Error("already known")) }, rec.id);
  await assert.rejects(rebroadcastWith({ getChainId: async () => 1, sendRaw: async () => void sent.push("x") }, rec.id), /chain 1/);
  await assert.rejects(rebroadcastWith({ getChainId: async () => ARC_TESTNET_CHAIN_ID, sendRaw: async () => {} }, "nope"), /not an open record/);
  updateRecord(rec.id, { serialized: undefined });
  await assert.rejects(rebroadcastWith({ getChainId: async () => ARC_TESTNET_CHAIN_ID, sendRaw: async () => void sent.push("y") }, rec.id), /nothing to re-send/);
  assert.equal(sent.length, 1);
});

test("abandon: refused while young, refused when a receipt exists, needs a reason, then marks FAILED", async () => {
  open();
  await assert.rejects(abandonWith(rdeps({}), "r", "stuck"), /too recent/);
  const now = later();
  await assert.rejects(abandonWith(rdeps({}), "r", " ", { now }), /reason/);
  await assert.rejects(abandonWith(rdeps({ getReceipt: async () => ({ status: "success", blockNumber: 3 }) }), "r", "stuck", { now }), /receipt/);
  await assert.rejects(abandonWith(rdeps({ getChainId: async () => 1 }), "r", "stuck", { now }), /chain 1/);
  // The nonce (4) is still free, so the transaction could still be mined: refused without the acknowledgement.
  await assert.rejects(abandonWith(rdeps({}), "r", "stuck", { now }), /could still be mined/);
  assert.equal(only().status, "UNKNOWN");
  const r = await abandonWith(rdeps({}), "r", "never sent", { now, couldStillMine: true });
  assert.equal(r.status, "FAILED");
  assert.match(r.reason!, /abandoned by operator: never sent/);
});

// ── deploying once ──

const dep = (over: Partial<JournalRecord>): JournalRecord => ({
  id: "d", createdAt: "", updatedAt: "", status: "CONFIRMED", action: "deploy", from: "0xF00", to: null,
  hash: "0xdd", nonce: 1, blockNumber: 50, contractAddress: "0xc0de", ...over,
});

test("deploy plan: an existing pin always refuses", () => {
  assert.equal(planDeploy([], true).kind, "refuse-pinned");
  assert.equal(planDeploy([dep({})], true).kind, "refuse-pinned");
});

test("deploy plan: an undecided earlier deployment refuses", () => {
  for (const status of ["PENDING", "SENT", "UNKNOWN"] as const) assert.equal(planDeploy([dep({ status })], false).kind, "refuse-open", status);
});

test("deploy plan: a confirmed deployment with no pin is pinned, never deployed again", () => {
  const plan = planDeploy([dep({})], false);
  assert.deepEqual({ ...plan, record: undefined }, { kind: "pin", address: "0xc0de", hash: "0xdd", blockNumber: 50, record: undefined });
  for (const missing of [{ contractAddress: undefined }, { hash: undefined }, { blockNumber: undefined }]) {
    assert.equal(planDeploy([dep(missing)], false).kind, "refuse-incomplete", JSON.stringify(Object.keys(missing)));
  }
});

test("deploy plan: deploys only when no earlier deployment could exist", () => {
  assert.equal(planDeploy([], false).kind, "deploy");
  assert.equal(planDeploy([dep({ status: "FAILED" }), dep({ action: "transfer" })], false).kind, "deploy");
});

test("deploy plan: each contract counts only its own deployments", () => {
  // SealedExam's confirmed deployment must never be pinned as PrivateExam's, or block it
  const sealed = dep({});
  assert.equal(planDeploy([sealed], false, "deploy-private").kind, "deploy");
  assert.equal(planDeploy([dep({ status: "UNKNOWN" })], false, "deploy-private").kind, "deploy");
  const priv = dep({ action: "deploy-private", contractAddress: "0xbeef" });
  const plan = planDeploy([sealed, priv], false, "deploy-private");
  assert.equal(plan.kind === "pin" && plan.address, "0xbeef");
  assert.equal(planDeploy([priv], false, "deploy").kind, "deploy");
  assert.equal(planDeploy([dep({ action: "deploy-private", status: "SENT" })], false, "deploy-private").kind, "refuse-open");
});

test("deploy plan: a retired version's deployment is skipped, so a new version can be deployed", () => {
  const v1 = dep({ contractAddress: "0xC0DE" });
  assert.equal(planDeploy([v1], false, "deploy", 5042002, ["0xc0de"]).kind, "deploy", "retired, matched case-insensitively");
  // the new version's own deployment still pins instead of deploying twice
  const v2 = dep({ id: "d2", hash: "0xee", blockNumber: 60, contractAddress: "0xf00d" });
  const plan = planDeploy([v1, v2], false, "deploy", 5042002, ["0xc0de"]);
  assert.equal(plan.kind === "pin" && plan.address, "0xf00d");
  // an undecided deployment is never skipped: it has no address to match, and it could be the new version
  assert.equal(planDeploy([v1, dep({ id: "d3", status: "UNKNOWN", contractAddress: undefined })], false, "deploy", 5042002, ["0xc0de"]).kind, "refuse-open");
  // retiring one address never hides another
  assert.equal(planDeploy([v1], false, "deploy", 5042002, ["0xbeef"]).kind, "pin");
  // a pin still refuses, retired or not
  assert.equal(planDeploy([], true, "deploy", 5042002, ["0xc0de"]).kind, "refuse-pinned");
  // an older record with no contract address is matched by its deploy transaction instead
  const legacy = dep({ contractAddress: undefined, hash: "0xAA11" });
  assert.equal(planDeploy([legacy], false, "deploy", 5042002, ["0xaa11"]).kind, "deploy");
  assert.equal(planDeploy([legacy], false, "deploy", 5042002, ["0xbb22"]).kind, "refuse-incomplete", "only its own hash retires it");
});

test("retired pins list both each address and its deploy transaction", () => {
  const text = JSON.stringify({ chainId: 5042002, address: "0xAbC0000000000000000000000000000000000000", deployTx: "0xDdD0000000000000000000000000000000000000000000000000000000000000" });
  assert.deepEqual(retiredFrom([{ name: "a.json", text }], 5042002), ["0xAbC0000000000000000000000000000000000000", "0xDdD0000000000000000000000000000000000000000000000000000000000000"]);
  assert.throws(() => retiredFrom([{ name: "a.json", text: JSON.stringify({ chainId: 1, address: `0x${"1".repeat(40)}`, deployTx: 5 }) }], 1), /a\.json.*deployTx/);
});

test("retired pins: this chain's addresses are read, and a broken file stops the deploy", () => {
  const pin = (o: object) => JSON.stringify({ chainId: 5042, address: "0xAbC0000000000000000000000000000000000000", ...o });
  assert.deepEqual(
    retiredFrom([{ name: "a.json", text: pin({}) }, { name: "b.json", text: pin({ chainId: 5042002, address: "0xdef0000000000000000000000000000000000000" }) }, { name: "notes.txt", text: "x" }], 5042),
    ["0xAbC0000000000000000000000000000000000000"],
    "other chains and non-JSON files are ignored",
  );
  assert.throws(() => retiredFrom([{ name: "bad.json", text: "{" }], 5042), /bad\.json/);
  assert.throws(() => retiredFrom([{ name: "typo.json", text: JSON.stringify({ chainId: 5042, adress: "0x1" }) }], 5042), /typo\.json.*address/);
  assert.throws(() => retiredFrom([{ name: "nochain.json", text: JSON.stringify({ address: "0x1" }) }], 5042), /nochain\.json.*chainId/);
});

test("retired pins for the verifier: one contract's pins for this chain, each complete", () => {
  const full = (o: object) => JSON.stringify({ chainId: 5042002, address: "0xAbC0000000000000000000000000000000000000", deployBlock: 7, codeHash: `0x${"a".repeat(64)}`, ...o });
  const files = [
    { name: "deployment.testnet.v1.json", text: full({}) },
    { name: "private-deployment.testnet.v1.json", text: full({ address: "0xdef0000000000000000000000000000000000000" }) },
    { name: "deployment.mainnet.v1.json", text: full({ chainId: 5042, address: "0x1230000000000000000000000000000000000000" }) },
  ];
  assert.deepEqual(retiredPinsFrom(files, 5042002, "deployment."), [{ address: "0xAbC0000000000000000000000000000000000000", deployBlock: 7, codeHash: `0x${"a".repeat(64)}` }]);
  assert.deepEqual(retiredPinsFrom(files, 5042002, "private-deployment.").map((p) => p.address), ["0xdef0000000000000000000000000000000000000"]);
  assert.throws(() => retiredPinsFrom([{ name: "deployment.x.json", text: full({ codeHash: "0x12" }) }], 5042002, "deployment."), /deployment\.x\.json.*codeHash/);
  assert.throws(() => retiredPinsFrom([{ name: "deployment.x.json", text: full({ deployBlock: "7" }) }], 5042002, "deployment."), /deployment\.x\.json.*deployBlock/);
  assert.throws(() => retiredPinsFrom([{ name: "deployment.x.json", text: "{" }], 5042002, "deployment."), /deployment\.x\.json/);
  assert.throws(() => retiredPinsFrom([{ name: "deployment.x.json", text: full({ deployBlock: -1 }) }], 5042002, "deployment."), /deployment\.x\.json.*deployBlock/);
  assert.throws(() => retiredPinsFrom([{ name: "deployment.x.json", text: full({ address: "0xabc" }) }], 5042002, "deployment."), /deployment\.x\.json.*20-byte address/);
});

test("abandon: nothing is abandoned if the record was settled meanwhile", async () => {
  open();
  const settle = rdeps({ getNonce: async () => (updateRecord("r", { status: "CONFIRMED" }), 4) });
  // unresolved() was read before the nonce lookup settled it; the guarded write must refuse.
  await assert.rejects(abandonWith(settle, "r", "stuck", { now: later(), couldStillMine: true }), /changed to CONFIRMED/);
  assert.equal(only().status, "CONFIRMED");
});

test("deploy plan: only this chain's deployments count, and a record with no chain is testnet's", () => {
  assert.equal(planDeploy([dep({ chainId: 5042002 })], false, "deploy", 5042).kind, "deploy", "a testnet deploy is never pinned on mainnet");
  assert.equal(planDeploy([dep({ status: "UNKNOWN", chainId: 5042002 })], false, "deploy", 5042).kind, "deploy");
  assert.equal(planDeploy([dep({})], false, "deploy", 5042).kind, "deploy", "legacy records are testnet's");
  assert.equal(planDeploy([dep({})], false, "deploy", 5042002).kind, "pin");
  assert.equal(planDeploy([dep({ chainId: 5042 })], false, "deploy", 5042).kind, "pin");
});

test("the chain check defaults to the chosen network: mainnet refuses testnet's chain and accepts its own", () => {
  const saved = { n: process.env.VIVA_NETWORK, e: process.env.VIVA_EPOCHS };
  process.env.VIVA_NETWORK = "mainnet";
  process.env.VIVA_EPOCHS = "2";
  try {
    assert.throws(() => assertChainId(5042002), /5042/);
    assert.doesNotThrow(() => assertChainId(5042));
  } finally {
    if (saved.n === undefined) delete process.env.VIVA_NETWORK; else process.env.VIVA_NETWORK = saved.n;
    if (saved.e === undefined) delete process.env.VIVA_EPOCHS; else process.env.VIVA_EPOCHS = saved.e;
  }
  assert.throws(() => assertChainId(5042), /5042002/);
});
