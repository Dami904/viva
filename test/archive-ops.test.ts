// `viva archive <bundle>`: publish a round's bundle to the Morse `rounds` collection, once, and confirm it reads back.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { archiveBundle, type ArchiveOpsDeps } from "../src/archive-ops.js";
import { ArchiveUnavailable, type Gql } from "../src/archive.js";

const BUNDLE = fs.readFileSync("examples/mainnet-round-1.bundle.json", "utf8");
const NAME = "round-5042-4fea87fc-1";
const PUB = "0x" + "a".repeat(64);
const TABLE = "0x" + "b".repeat(64);
const U256 = "79177837544890664523462742061140504282497048081904435415654668140841416187696";
const BLOB = "MN9iwjEI-3zNdgrA6zikVV_ZYHhcLop6ruNFMmQRDa8";

/** A fake Sui + Walrus + Morse: `entries` is what GraphQL lists; `stored` is what the aggregator serves. */
function world(o: { entries?: { id: number; name: string; heads: number }[]; stored?: string; collection?: boolean; morseOut?: (args: string[]) => string; visibleAfterSend?: boolean } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "viva-archive-"));
  const calls: string[][] = [];
  let entries = o.entries ?? [];
  let stored = o.stored;
  const gql: Gql = async (q) => {
    if (q.includes("object(address")) {
      if (q.includes(" o0: ") || q.startsWith("{ o0")) return { o0: { asMoveObject: { contents: { json: { blob_id: U256 } } } } };
      return { object: { asMoveObject: { contents: { json: { collections: { contents: o.collection === false ? [] : [{ key: "rounds", value: { entries: { id: TABLE } } }] } } } } } };
    }
    return {
      address: {
        dynamicFields: {
          pageInfo: { hasNextPage: false, endCursor: null },
          nodes: entries.map((e) => ({
            name: { json: String(e.id) },
            value: { json: { name: e.name, public_head: String(e.heads - 1), draft_head: null, revisions: Array.from({ length: e.heads }, () => ({ blob_ref: { "@variant": "Blob", pos0: "0x" + "c".repeat(64) }, content_type: "application/json", encrypted: false, author: "0xa" })) } },
          })),
        },
      },
    };
  };
  const d: ArchiveOpsDeps = {
    network: "mainnet",
    epochs: "26",
    gql,
    publication: async () => PUB,
    readBlob: async (id) => (id === BLOB && stored !== undefined ? { kind: "ok", bytes: new TextEncoder().encode(stored) } : { kind: "missing" }),
    morse: async (args) => {
      calls.push(args);
      if (o.visibleAfterSend !== false) {
        const i = args.indexOf("publish-direct");
        if (i >= 0) entries = entries.map((e) => (e.id === Number(args[i + 1]) ? { ...e, heads: e.heads + 1 } : e));
        else entries = [...entries, { id: 7, name: NAME, heads: 1 }];
        stored = BUNDLE;
      }
      return o.morseOut ? o.morseOut(args) : JSON.stringify({ network: "mainnet", digest: "D1", entryId: 7, revisionId: 0 });
    },
    pendingFile: path.join(dir, "archive-pending.json"),
    sleep: async () => {},
    confirmTries: 3,
  };
  return { d, calls, dir };
}

test("a new round is added to the rounds collection, named for its chain, contract and round, then read back", async () => {
  const w = world();
  const r = await archiveBundle(w.d, "b.json", BUNDLE);
  assert.equal(r.status, "added");
  assert.equal(r.name, NAME);
  assert.equal(w.calls.length, 1);
  const a = w.calls[0]!;
  assert.deepEqual(a.slice(a.indexOf("entry")), ["entry", "add", NAME, "-f", "b.json", "--content-type", "application/json", "--epochs", "26", "-P", PUB, "-C", "rounds"]);
  assert.ok(a.indexOf("--network") >= 0 && a[a.indexOf("--network") + 1] === "mainnet" && a[a.indexOf("--profile") + 1] === "viva-mainnet");
  assert.deepEqual(JSON.parse(fs.readFileSync(w.d.pendingFile, "utf8")), {}, "the pending marker is cleared once it reads back");
});

test("a round already archived with the same bytes sends nothing", async () => {
  const w = world({ entries: [{ id: 3, name: NAME, heads: 1 }], stored: BUNDLE });
  const r = await archiveBundle(w.d, "b.json", BUNDLE);
  assert.equal(r.status, "unchanged");
  assert.equal(w.calls.length, 0);
});

test("a round whose archived bytes differ gets a new revision on the same entry, not a second entry", async () => {
  const w = world({ entries: [{ id: 3, name: NAME, heads: 1 }], stored: "{\"older\":true}" });
  const r = await archiveBundle(w.d, "b.json", BUNDLE);
  assert.equal(r.status, "revised");
  const a = w.calls[0]!;
  assert.deepEqual(a.slice(a.indexOf("revision"), a.indexOf("revision") + 3), ["revision", "publish-direct", "3"]);
  assert.ok(a.includes("-C") && a[a.indexOf("-C") + 1] === "rounds");
});

test("without a rounds collection nothing is sent, and the message says how to make one", async () => {
  const w = world({ collection: false });
  await assert.rejects(archiveBundle(w.d, "b.json", BUNDLE), /collection create rounds/);
  assert.equal(w.calls.length, 0);
});

test("the pending marker is written before Morse is called, and kept when the result never shows up", async () => {
  const w = world({ visibleAfterSend: false });
  w.d.morse = async (args) => {
    w.calls.push(args);
    assert.ok(fs.existsSync(w.d.pendingFile) && JSON.parse(fs.readFileSync(w.d.pendingFile, "utf8"))[NAME], "marker exists while Morse runs");
    return JSON.stringify({ network: "mainnet", digest: "D9" });
  };
  const r = await archiveBundle(w.d, "b.json", BUNDLE);
  assert.equal(r.status, "sent-unconfirmed");
  assert.equal(JSON.parse(fs.readFileSync(w.d.pendingFile, "utf8"))[NAME].digest, "D9");
});

test("a pending archive that is still not visible blocks a second send (a timeout is never re-sent blind)", async () => {
  const w = world();
  fs.writeFileSync(w.d.pendingFile, JSON.stringify({ [NAME]: { digest: null, at: "earlier" } }));
  await assert.rejects(archiveBundle(w.d, "b.json", BUNDLE), /not visible yet/);
  assert.equal(w.calls.length, 0);
});

test("a pending archive that has since become visible with these bytes is confirmed, not re-sent", async () => {
  const w = world({ entries: [{ id: 3, name: NAME, heads: 1 }], stored: BUNDLE });
  fs.writeFileSync(w.d.pendingFile, JSON.stringify({ [NAME]: { digest: "D1", at: "earlier" } }));
  const r = await archiveBundle(w.d, "b.json", BUNDLE);
  assert.equal(r.status, "unchanged");
  assert.equal(w.calls.length, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(w.d.pendingFile, "utf8")), {});
});

test("a Morse reply naming another network is refused, with its digest and network on record", async () => {
  const w = world({ morseOut: () => JSON.stringify({ network: "testnet", digest: "DX" }) });
  await assert.rejects(archiveBundle(w.d, "b.json", BUNDLE), /testnet/);
  const m = JSON.parse(fs.readFileSync(w.d.pendingFile, "utf8"))[NAME];
  assert.equal(m.digest, "DX");
  assert.equal(m.network, "testnet");
});

test("Morse failing or timing out leaves the marker, and a re-run sends nothing until it's settled", async () => {
  const w = world({ visibleAfterSend: false });
  w.d.morse = async (args) => {
    w.calls.push(args);
    throw new Error("Command failed: timed out");
  };
  await assert.rejects(archiveBundle(w.d, "b.json", BUNDLE), /may or may not have stored it/);
  assert.equal(JSON.parse(fs.readFileSync(w.d.pendingFile, "utf8"))[NAME].digest, null);
  await assert.rejects(archiveBundle(w.d, "b.json", BUNDLE), /not visible yet/);
  assert.equal(w.calls.length, 1, "the second run sent nothing");
});

test("a Morse reply that isn't JSON keeps the marker and says what came back", async () => {
  const w = world({ morseOut: () => "Error: relay tip too high" });
  await assert.rejects(archiveBundle(w.d, "b.json", BUNDLE), /wasn't JSON.*relay tip/);
  assert.ok(JSON.parse(fs.readFileSync(w.d.pendingFile, "utf8"))[NAME]);
});

test("a GraphQL outage before sending sends nothing", async () => {
  const w = world();
  w.d.gql = async () => {
    throw new ArchiveUnavailable("down");
  };
  await assert.rejects(archiveBundle(w.d, "b.json", BUNDLE), ArchiveUnavailable);
  assert.equal(w.calls.length, 0);
});

test("a GraphQL outage while confirming reports 'sent, unconfirmed' with the digest, not a crash", async () => {
  const w = world();
  const real = w.d.gql;
  w.d.morse = async (args) => {
    w.calls.push(args);
    w.d.gql = async () => {
      throw new ArchiveUnavailable("down");
    };
    return JSON.stringify({ network: "mainnet", digest: "D5" });
  };
  void real;
  const r = await archiveBundle(w.d, "b.json", BUNDLE);
  assert.equal(r.status, "sent-unconfirmed");
  assert.equal(r.digest, "D5");
  assert.equal(JSON.parse(fs.readFileSync(w.d.pendingFile, "utf8"))[NAME].digest, "D5");
});

test("an entry of the same name whose public revision can't be read blocks the send", async () => {
  const w = world();
  const inner = w.d.gql;
  w.d.gql = async (q) => {
    const r = (await inner(q)) as { address?: { dynamicFields: { nodes: { value: { json: { revisions: { encrypted: boolean }[] } } }[] } } };
    if (r.address) r.address.dynamicFields.nodes = [{ name: { json: "3" }, value: { json: { name: NAME, public_head: "0", draft_head: null, revisions: [{ blob_ref: { "@variant": "Blob", pos0: "0x1" }, encrypted: true }] } } }] as never;
    return r;
  };
  await assert.rejects(archiveBundle(w.d, "b.json", BUNDLE), /can't be read/);
  assert.equal(w.calls.length, 0);
});

test("a corrupt marker file stops the run with a message naming it", async () => {
  const w = world();
  fs.writeFileSync(w.d.pendingFile, "{ half written");
  await assert.rejects(archiveBundle(w.d, "b.json", BUNDLE), /marker file .* is unreadable/);
  assert.equal(w.calls.length, 0);
});

test("a second run while one holds the lock sends nothing; the lock is released afterwards", async () => {
  const w = world();
  fs.writeFileSync(`${w.d.pendingFile}.lock`, "123");
  await assert.rejects(archiveBundle(w.d, "b.json", BUNDLE), /another archive run/);
  assert.equal(w.calls.length, 0);
  fs.rmSync(`${w.d.pendingFile}.lock`);
  await archiveBundle(w.d, "b.json", BUNDLE);
  assert.equal(fs.existsSync(`${w.d.pendingFile}.lock`), false);
});

test("a file that isn't a valid bundle is refused before anything is read or sent", async () => {
  const w = world();
  await assert.rejects(archiveBundle(w.d, "b.json", "{\"not\":\"a bundle\"}"));
  assert.equal(w.calls.length, 0);
});

test("a listing too long to read in full sends nothing", async () => {
  const w = world();
  const inner = w.d.gql;
  w.d.gql = async (q) => {
    const r = (await inner(q)) as { address?: { dynamicFields: { pageInfo: { hasNextPage: boolean; endCursor: string | null } } } };
    if (r.address) r.address.dynamicFields.pageInfo = { hasNextPage: true, endCursor: "more" };
    return r;
  };
  await assert.rejects(archiveBundle(w.d, "b.json", BUNDLE), /more entries than this command reads/);
  assert.equal(w.calls.length, 0);
});
