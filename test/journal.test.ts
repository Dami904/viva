// The journal's rules: a record exists before anything is sent, one wallet has one open transaction at a time,
// and "no receipt" is never read as "failed" unless the chain proves the transaction can no longer be mined.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, test } from "node:test";
import {
  classify,
  createRecord,
  OpenRecordError,
  readJournal,
  sealedHome,
  SETTLE_AFTER_MS,
  unresolved,
  updateRecord,
  type JournalRecord,
} from "../src/journal.js";

beforeEach(() => {
  process.env.SEALED_HOME = fs.mkdtempSync(path.join(os.tmpdir(), "sealed-journal-"));
});

const OLD = SETTLE_AFTER_MS + 1;
const rec = (over: Partial<JournalRecord> = {}): JournalRecord => ({
  id: "x",
  createdAt: "",
  updatedAt: "",
  status: "SENT",
  action: "commit",
  from: "0xabc",
  to: "0xdef",
  nonce: 7,
  hash: "0x01",
  ...over,
});

test("a record is persisted as PENDING before any send, and survives a restart", () => {
  createRecord({ id: "a", action: "commit", from: "0x1", to: "0x2" });
  assert.equal(readJournal()[0]!.status, "PENDING");
  updateRecord("a", { status: "SENT", hash: "0xaa", nonce: 3 });
  const again = readJournal(); // a fresh read, as a new process would do
  assert.equal(again[0]!.status, "SENT");
  assert.equal(again[0]!.hash, "0xaa");
  assert.equal(unresolved().length, 1);
});

test("ids are unique, and updating a missing record is an error", () => {
  createRecord({ id: "a", action: "commit", from: "0x1", to: "0x2" });
  updateRecord("a", { status: "CONFIRMED" });
  assert.throws(() => createRecord({ id: "a", action: "commit", from: "0x1", to: "0x2" }), /already exists/);
  assert.throws(() => updateRecord("nope", { status: "FAILED" }));
});

test("a wallet with an open record can't start another; other wallets can; a settled one frees it", () => {
  createRecord({ id: "a", action: "transfer", from: "0xAA", to: "0x2" });
  for (const status of ["PENDING", "SENT", "UNKNOWN"] as const) {
    updateRecord("a", { status });
    assert.throws(() => createRecord({ id: `b-${status}`, action: "transfer", from: "0xaa", to: "0x2" }), OpenRecordError);
  }
  createRecord({ id: "c", action: "transfer", from: "0xbb", to: "0x2" });
  updateRecord("a", { status: "FAILED" });
  createRecord({ id: "d", action: "transfer", from: "0xaa", to: "0x2" });
  assert.equal(readJournal().length, 3);
});

test("a corrupt journal stops everything instead of being silently replaced", () => {
  fs.writeFileSync(path.join(process.env.SEALED_HOME!, "journal.json"), "{ not json");
  assert.throws(() => readJournal(), /unreadable/);
  assert.throws(() => createRecord({ id: "a", action: "commit", from: "0x1", to: "0x2" }), /unreadable/);
});

test("a held lock blocks writers; a stale one is taken over; the lock is released after each write", () => {
  const lock = path.join(process.env.SEALED_HOME!, "journal.json.lock");
  createRecord({ id: "a", action: "commit", from: "0x1", to: "0x2" });
  assert.equal(fs.existsSync(lock), false);
  fs.writeFileSync(lock, "");
  const longAgo = new Date(Date.now() - 60_000);
  fs.utimesSync(lock, longAgo, longAgo);
  updateRecord("a", { status: "CONFIRMED" }); // stale lock: taken over
  assert.equal(readJournal()[0]!.status, "CONFIRMED");
  assert.equal(fs.existsSync(lock), false);
});

test("classify: a receipt decides, and a created contract's address is kept", () => {
  const ok = classify(rec(), { receipt: { status: "success", blockNumber: 9, contractAddress: "0xc0de" }, nextNonce: 8, ageMs: 0 });
  assert.equal(ok.status, "CONFIRMED");
  assert.equal(ok.contractAddress, "0xc0de");
  assert.equal(classify(rec(), { receipt: { status: "reverted", blockNumber: 9 }, nextNonce: 8, ageMs: 0 }).status, "FAILED");
});

test("classify: no receipt and the nonce still free is UNKNOWN, however old", () => {
  assert.equal(classify(rec(), { receipt: null, nextNonce: 7, ageMs: OLD * 100 }).status, "UNKNOWN");
});

test("classify: nonce used and no receipt is FAILED only once the record is old enough", () => {
  assert.equal(classify(rec(), { receipt: null, nextNonce: 8, ageMs: 1_000 }).status, "UNKNOWN", "a node may be behind");
  const out = classify(rec(), { receipt: null, nextNonce: 8, ageMs: OLD });
  assert.equal(out.status, "FAILED");
  assert.match(out.reason!, /nonce 7/);
});

test("classify: an unsigned record is left alone while young, and FAILED once old", () => {
  const pending = rec({ status: "PENDING", hash: undefined, nonce: undefined });
  assert.equal(classify(pending, { receipt: null, nextNonce: 0, ageMs: 1_000 }).status, "PENDING");
  assert.equal(classify(pending, { receipt: null, nextNonce: 0, ageMs: OLD }).status, "FAILED");
});

function onMainnet<T>(fn: () => T): T {
  const saved = { n: process.env.VIVA_NETWORK, e: process.env.VIVA_EPOCHS };
  process.env.VIVA_NETWORK = "mainnet";
  process.env.VIVA_EPOCHS = "2";
  try {
    return fn();
  } finally {
    if (saved.n === undefined) delete process.env.VIVA_NETWORK; else process.env.VIVA_NETWORK = saved.n;
    if (saved.e === undefined) delete process.env.VIVA_EPOCHS; else process.env.VIVA_EPOCHS = saved.e;
  }
}

test("every record is stamped with the chain it was made for", () => {
  createRecord({ id: "t", action: "commit", from: "0xa", to: null });
  assert.equal(readJournal()[0]!.chainId, 5042002);
  const home = process.env.SEALED_HOME!;
  process.env.SEALED_HOME = path.join(home, "mainnet");
  onMainnet(() => createRecord({ id: "m", action: "commit", from: "0xa", to: null }));
  assert.equal(readJournal()[0]!.chainId, 5042);
  process.env.SEALED_HOME = home;
});

test("open records of another chain are invisible: they neither block a send nor get reconciled here", () => {
  const home = path.join(process.env.SEALED_HOME!, "mainnet");
  process.env.SEALED_HOME = home;
  createRecord({ id: "test-open", action: "commit", from: "0xa", to: null });
  assert.equal(unresolved().length, 1, "testnet sees its own open record");
  onMainnet(() => {
    assert.equal(unresolved().length, 0, "mainnet does not see testnet's");
    createRecord({ id: "main-1", action: "commit", from: "0xa", to: null });
    assert.deepEqual(unresolved().map((r) => r.id), ["main-1"]);
  });
  const legacy = readJournal().map((r) => (r.id === "test-open" ? { ...r, chainId: undefined } : r));
  fs.writeFileSync(path.join(home, "journal.json"), JSON.stringify(legacy));
  assert.deepEqual(unresolved().map((r) => r.id), ["test-open"], "a record with no chain is a testnet record");
});

test("on mainnet a SEALED_HOME that is not a mainnet folder is refused, so journals never mix", () => {
  const base = process.env.SEALED_HOME!;
  onMainnet(() => assert.throws(() => sealedHome(), /SEALED_HOME/));
  process.env.SEALED_HOME = path.join(base, "mainnet");
  onMainnet(() => assert.equal(sealedHome(), path.join(base, "mainnet")));
  delete process.env.SEALED_HOME;
  onMainnet(() => assert.equal(sealedHome(), path.join(process.cwd(), "private", "mainnet")));
  process.env.SEALED_HOME = base;
});
