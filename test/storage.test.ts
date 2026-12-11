// Storage rules with a fake network and a fake Morse CLI.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, test } from "node:test";
import { contentHash } from "../src/core.js";
import { checkBlob, makeStorage, morseAddArgs, type HttpResponse, type StorageDeps } from "../src/storage.js";

beforeEach(() => {
  process.env.SEALED_QUIET = "1";
});

const bytes = (s: string) => new TextEncoder().encode(s);
const resp = (status: number, body: string | Uint8Array): HttpResponse => ({
  status,
  bytes: async () => (typeof body === "string" ? bytes(body) : body),
  text: async () => (typeof body === "string" ? body : new TextDecoder().decode(body)),
});

function world(over: Partial<StorageDeps> = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "viva-blobs-"));
  const stored = new Map<string, Uint8Array>();
  const gets: string[] = [];
  const adds: string[] = [];
  const deps: StorageDeps = {
    aggregator: "https://agg",
    network: "testnet",
    dir,
    sleep: async () => {},
    get: async (url) => {
      gets.push(url);
      const id = url.split("/").pop()!;
      const b = stored.get(id);
      return b ? resp(200, b) : resp(404, '{"error":{"details":[{"reason":"BLOB_NOT_FOUND"}]}}');
    },
    morseAdd: async (name, file) => {
      adds.push(name);
      const b = new Uint8Array(fs.readFileSync(file));
      const id = `blob-${contentHash(b).slice(2, 12)}`;
      stored.set(id, b);
      return `{ "blobId": "${id}", "digest": "D" }`;
    },
    ...over,
  };
  return { s: makeStorage(deps), dir, stored, gets, adds };
}

test("checkBlob: right bytes pass; wrong bytes, missing, invalid and unavailable each fail with their own message", () => {
  const b = bytes("hello");
  const h = contentHash(b);
  assert.deepEqual(checkBlob({ kind: "ok", bytes: b }, h, "q"), b);
  assert.throws(() => checkBlob({ kind: "ok", bytes: bytes("hellO") }, h, "q"), /Arc recorded/);
  assert.throws(() => checkBlob({ kind: "missing" }, h, "q"), /does not exist/);
  assert.throws(() => checkBlob({ kind: "invalid" }, h, "q"), /not a valid Walrus ID/);
  assert.throws(() => checkBlob({ kind: "unavailable", why: "503" }, h, "q"), (e: Error) => /could not be reached/.test(e.message) && !/does not exist/.test(e.message));
});

test("reads: a thrown network error or timeout is unavailable, never missing", async () => {
  for (const err of [new Error("ECONNRESET"), Object.assign(new Error("aborted"), { name: "TimeoutError" })]) {
    const { s } = world({ get: async () => Promise.reject(err) });
    assert.equal((await s.fetchOnce("x")).kind, "unavailable");
  }
  const { s } = world({ get: async () => resp(503, "BLOB_NOT_FOUND") });
  assert.equal((await s.fetchOnce("x")).kind, "unavailable");
});

test("reads: only unavailable is tried again; missing is final", async () => {
  const flaky = world({ get: async () => resp(502, "bad gateway") });
  assert.equal((await flaky.s.fetchBlob("x", 3)).kind, "unavailable");
  let tries = 0;
  const recovers = world({ get: async () => (++tries < 3 ? resp(503, "") : resp(200, "ok")) });
  assert.equal((await recovers.s.fetchBlob("x", 3)).kind, "ok", "an outage that clears is read on a later try");
  assert.equal(tries, 3);
  let n = 0;
  const counting = world({ get: async () => (n++, resp(404, "BLOB_NOT_FOUND")) });
  assert.equal((await counting.s.fetchBlob("x", 3)).kind, "missing");
  assert.equal(n, 1);
});

test("upload: Morse failing with no output (a missing profile, as measured on mainnet) names the profile to set up, keeps its marker, records nothing", async () => {
  const w = world({ morseAdd: async () => Promise.reject(Object.assign(new Error("Command failed"), { stderr: "", code: 1 })) });
  await assert.rejects(w.s.upload("q", bytes("{}")), (e: Error) => /viva-testnet/.test(e.message) && /publication/.test(e.message));
  assert.equal(w.s.pending().length, 1, "the attempt stays on record");
  assert.equal(fs.existsSync(path.join(w.dir, "index.json")), false, "nothing is indexed");
});

test("upload: stores, reads back, records it, and reuses it for the same bytes", async () => {
  const w = world();
  const a = await w.s.upload("q", bytes("{}"));
  assert.equal(w.adds.length, 1);
  const b = await w.s.upload("q-again", bytes("{}"));
  assert.equal(b.blobId, a.blobId);
  assert.equal(w.adds.length, 1, "no second upload for the same bytes");
  assert.deepEqual(w.s.pending(), []);
  assert.ok(fs.existsSync(path.join(w.dir, `${a.hash}.bin`)), "a local copy is kept for restore");
});

test("upload: a failed Morse run is tried once, leaves a pending marker, and records nothing", async () => {
  let runs = 0;
  let markerAtStart = false;
  const w = world({
    morseAdd: async () => {
      runs++;
      markerAtStart = fs.readdirSync(w.dir).some((f) => f.startsWith("pending-"));
      throw Object.assign(new Error("exit 1"), { stderr: "Too many failures" });
    },
  });
  await assert.rejects(w.s.upload("q", bytes("{}")), /safe: the same bytes get the same blob ID/);
  assert.equal(runs, 1);
  assert.equal(markerAtStart, true, "the attempt is on record before Morse runs");
  assert.equal(w.s.pending().length, 1);
  await assert.rejects(w.s.upload("q", bytes("{}")));
  assert.equal(w.s.pending().length, 2, "each attempt keeps its own marker");
  assert.equal(fs.existsSync(path.join(w.dir, "index.json")), false);
});

test("upload: a blob that reads back different bytes is refused and not recorded", async () => {
  const w = world({ get: async () => resp(200, "something else") });
  await assert.rejects(w.s.upload("q", bytes("{}")), /reads back different bytes/);
  assert.equal(fs.existsSync(path.join(w.dir, "index.json")), false);
});

test("upload: a blob that never becomes readable is refused", async () => {
  const w = world({ get: async () => resp(503, "") });
  await assert.rejects(w.s.upload("q", bytes("{}")), /could not be read back \(unavailable\)/);
});

test("upload: a corrupt index is treated as empty instead of blocking uploads", async () => {
  const w = world();
  fs.mkdirSync(w.dir, { recursive: true });
  fs.writeFileSync(path.join(w.dir, "index.json"), "{ broken");
  await w.s.upload("q", bytes("{}"));
  assert.equal(w.adds.length, 1);
});

test("a torn local copy is replaced instead of trusted", async () => {
  const w = world();
  const b = bytes('{"a":1}');
  const { file } = w.s.saveLocal(b);
  fs.writeFileSync(file, "{\"a\"");
  w.s.saveLocal(b);
  assert.equal(fs.readFileSync(file, "utf8"), '{"a":1}');
});

test("a successful upload clears every marker for those bytes; a corrupt marker is reported, not fatal", async () => {
  const w = world();
  fs.mkdirSync(w.dir, { recursive: true });
  fs.writeFileSync(path.join(w.dir, "pending-junk.json"), "{ nope");
  await w.s.upload("q", bytes("{}"));
  assert.deepEqual(w.s.pending().map((p) => [p.file, p.unreadable]), [["pending-junk.json", true]]);
});

test("uploads name the Walrus network on the command line, so the active Morse profile can't pick mainnet", () => {
  const args = morseAddArgs("testnet", "q.json", "/tmp/q.json", "application/json", "10");
  const i = args.indexOf("--network");
  assert.ok(i >= 0 && args[i + 1] === "testnet", "--network testnet is passed");
  assert.ok(i < args.indexOf("entry"), "--network is a global flag, so it comes before the subcommand");
  assert.deepEqual(args.slice(args.indexOf("entry")), ["entry", "add", "q.json", "-f", "/tmp/q.json", "--content-type", "application/json", "--epochs", "10", "-C", "posts"]);
});

test("uploads name the posts collection, so creating another collection (which Morse makes active) can't redirect them", () => {
  const args = morseAddArgs("mainnet", "q.json", "/tmp/q.json", "application/json", "10");
  const i = args.indexOf("-C");
  assert.ok(i > args.indexOf("add") && args[i + 1] === "posts", "-C posts is passed to entry add");
});

test("uploads name Viva's own Morse profile for their network, never Morse's default or another project's", () => {
  for (const net of ["testnet", "mainnet"]) {
    const args = morseAddArgs(net, "q.json", "/tmp/q.json", "application/json", "10");
    const i = args.indexOf("--profile");
    assert.ok(i >= 0 && args[i + 1] === `viva-${net}`, `--profile viva-${net} is passed`);
    assert.ok(i < args.indexOf("entry"), "--profile is a global flag, so it comes before the subcommand");
  }
});

test("an upload Morse reports on a different network is refused, never recorded, and its spend stays on record", async () => {
  let net = "mainnet";
  const { s, dir, stored } = world({
    morseAdd: async (_name, file) => {
      const b = new Uint8Array(fs.readFileSync(file));
      const id = `blob-${contentHash(b).slice(2, 12)}`;
      if (net === "testnet") stored.set(id, b);
      return `{ "blobId": "${id}", "digest": "D1", "network": "${net}" }`;
    },
  });
  await assert.rejects(s.upload("q", bytes("hi")), (e: Error) =>
    /blob-\w+ \(tx D1\) on mainnet, not testnet/.test(e.message) && /MORSE_NETWORK/.test(e.message) && /safe/.test(e.message));
  assert.ok(!fs.existsSync(path.join(dir, "index.json")), "nothing is indexed");
  assert.equal(s.pending().length, 1, "the attempt stays pending");
  const records = () => fs.readdirSync(dir).filter((f) => f.startsWith("wrong-network-"));
  assert.equal(records().length, 1);
  const rec = JSON.parse(fs.readFileSync(path.join(dir, records()[0]!), "utf8"));
  assert.deepEqual([rec.network, rec.expected, rec.digest], ["mainnet", "testnet", "D1"]);

  net = "testnet";
  await s.upload("q", bytes("hi"));
  assert.equal(s.pending().length, 0);
  assert.equal(records().length, 1, "a later good upload does not erase the record of the wrong-network spend");
});

test("an upload whose Morse output names no network is still accepted (the flag already chose it)", async () => {
  const { s, stored } = world({
    morseAdd: async (_name, file) => {
      const b = new Uint8Array(fs.readFileSync(file));
      const id = `blob-${contentHash(b).slice(2, 12)}`;
      stored.set(id, b);
      return `{ "blobId": "${id}", "digest": "D" }`;
    },
  });
  const r = await s.upload("q", bytes("hello"));
  assert.match(r.blobId, /^blob-/);
});
