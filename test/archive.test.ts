// Viva's round archive on Morse: read with Sui GraphQL (docs/API_NOTES.md), planned so a re-run never adds twice.

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  ArchiveUnavailable,
  archiveName,
  blobIdFromU256,
  gqlData,
  listArchive,
  planArchive,
  readBlobIds,
  type ArchiveEntry,
  type Gql,
} from "../src/archive.js";

const PUB = "0xcd97c8be54426248a891f7ef27788c63eaf46959802487e07f2ebb48d6b0f48f";
const TABLE = "0x2f1768a33b338c869dbff892e0bb4a028aee3def66cebe1f8459ba781fe58e3a";

test("a Walrus Blob object's u256 blob_id becomes the aggregator's blob ID (measured vector)", () => {
  assert.equal(blobIdFromU256("79177837544890664523462742061140504282497048081904435415654668140841416187696"), "MN9iwjEI-3zNdgrA6zikVV_ZYHhcLop6ruNFMmQRDa8");
  assert.throws(() => blobIdFromU256("12x"), /blob_id/);
  assert.throws(() => blobIdFromU256((2n ** 256n).toString()), /blob_id/);
});

test("an entry's name says which chain, contract and round it holds", () => {
  assert.equal(archiveName({ chainId: 5042, contract: "0x4FEA87fc854738f3f49f835ff38d4a86f093dea1", roundId: 1 }), "round-5042-4fea87fc-1");
});

test("GraphQL errors arrive with HTTP 200: an errors array or a bad status is an outage, never an empty answer", () => {
  assert.deepEqual(gqlData(200, { data: { object: null } }), { object: null });
  assert.throws(() => gqlData(200, { data: null, errors: [{ message: "Page size is too large: 500 > 50" }] }), (e) => e instanceof ArchiveUnavailable && /Page size/.test(e.message));
  assert.throws(() => gqlData(503, "upstream"), ArchiveUnavailable);
  assert.throws(() => gqlData(200, "not json at all"), ArchiveUnavailable);
});

function entryNode(id: number, name: string, over: Partial<{ public_head: string | null; encrypted: boolean; variant: string }> = {}) {
  return {
    name: { json: String(id) },
    value: {
      json: {
        name,
        revisions: [
          { blob_ref: { "@variant": over.variant ?? "Blob", pos0: `0xb${id}` }, content_type: "application/json", encrypted: over.encrypted ?? false, access_policy: 0, seal_id: null, author: "0xa" },
          { blob_ref: { "@variant": over.variant ?? "Blob", pos0: `0xc${id}` }, content_type: "application/json", encrypted: over.encrypted ?? false, access_policy: 0, seal_id: null, author: "0xa" },
        ],
        draft_head: null,
        public_head: "public_head" in over ? over.public_head : "1",
      },
    },
  };
}

function fakeGql(pages: unknown[][], opts: { collection?: string | null } = {}): { gql: Gql; queries: string[] } {
  const queries: string[] = [];
  const gql: Gql = async (q) => {
    queries.push(q);
    if (q.includes("object(address")) {
      if (opts.collection === null) return { object: null };
      return { object: { asMoveObject: { contents: { json: { collections: { contents: [{ key: opts.collection ?? "rounds", value: { entries: { id: TABLE } } }] } } } } } };
    }
    const n = queries.filter((x) => x.includes("dynamicFields")).length - 1;
    return { address: { dynamicFields: { pageInfo: { hasNextPage: n < pages.length - 1, endCursor: `c${n}` }, nodes: pages[n] ?? [] } } };
  };
  return { gql, queries };
}

test("the archive lists every public, unencrypted round entry at its public head, across pages", async () => {
  const { gql, queries } = fakeGql([
    [entryNode(0, "round-5042-4fea87fc-1"), entryNode(1, "viva-r1-entry-junk")],
    [entryNode(2, "round-5042002-bb005e23-2"), entryNode(3, "round-5042002-bb005e23-3", { public_head: null }), entryNode(4, "round-5042-4fea87fc-2", { encrypted: true }), entryNode(5, "round-5042-4fea87fc-3", { variant: "Quilt" })],
  ]);
  const r = await listArchive(gql, PUB, "rounds");
  assert.equal(r.state, "ok");
  if (r.state !== "ok") return;
  assert.deepEqual(r.entries.map((e) => [e.id, e.name, e.revision, e.blobObjectId]), [
    [0, "round-5042-4fea87fc-1", 1, "0xc0"],
    [2, "round-5042002-bb005e23-2", 1, "0xc2"],
  ]);
  assert.equal(r.truncated, false);
  assert.ok(queries.some((q) => q.includes('after: "c0"')), "the second page continues from the first page's cursor");
  assert.ok(queries.every((q) => !/first: (\d{3,}|5[1-9])/.test(q)), "never asks for more than 50 a page");
});

test("a listing that comes back empty-handed for an existing collection is an outage, never 'no entries'", async () => {
  const gql: Gql = async (q) =>
    q.includes("object(address") ? { object: { asMoveObject: { contents: { json: { collections: { contents: [{ key: "rounds", value: { entries: { id: TABLE } } }] } } } } } } : { address: null };
  await assert.rejects(listArchive(gql, PUB, "rounds"), ArchiveUnavailable);
});

test("a round entry whose public head can't be used is reported by name, so nobody adds a second one", async () => {
  const { gql } = fakeGql([[entryNode(0, "round-5042-4fea87fc-1", { encrypted: true }), entryNode(1, "viva-r1-junk", { encrypted: true })]]);
  const r = await listArchive(gql, PUB, "rounds");
  assert.ok(r.state === "ok");
  if (r.state === "ok") assert.deepEqual(r.unreadable, ["round-5042-4fea87fc-1"]);
});

test("past the page cap the archive says it is truncated instead of silently stopping", async () => {
  const { gql } = fakeGql([[entryNode(0, "round-5042-4fea87fc-1")], [entryNode(1, "round-5042-4fea87fc-2")], [entryNode(2, "round-5042-4fea87fc-3")]]);
  const r = await listArchive(gql, PUB, "rounds", 2);
  assert.ok(r.state === "ok" && r.truncated && r.entries.length === 2);
});

test("no publication, or no rounds collection, is 'absent', not an outage", async () => {
  assert.equal((await listArchive(fakeGql([], { collection: null }).gql, PUB, "rounds")).state, "absent");
  assert.equal((await listArchive(fakeGql([], { collection: "posts" }).gql, PUB, "rounds")).state, "absent");
});

test("an outage while listing is thrown as ArchiveUnavailable", async () => {
  await assert.rejects(listArchive(async () => { throw new ArchiveUnavailable("down"); }, PUB, "rounds"), ArchiveUnavailable);
});

test("blob IDs for many entries come from one batched query, and a missing blob object is left out", async () => {
  const seen: string[] = [];
  const gql: Gql = async (q) => {
    seen.push(q);
    return { o0: { asMoveObject: { contents: { json: { blob_id: "79177837544890664523462742061140504282497048081904435415654668140841416187696" } } } }, o1: null };
  };
  const ids = await readBlobIds(gql, ["0xe7fc", "0xdead"]);
  assert.equal(seen.length, 1);
  assert.deepEqual([...ids], [["0xe7fc", "MN9iwjEI-3zNdgrA6zikVV_ZYHhcLop6ruNFMmQRDa8"]]);
});

const entry: ArchiveEntry = { id: 4, name: "round-5042-4fea87fc-1", revision: 0, blobObjectId: "0xb", contentType: "application/json", author: "0xa" };
const bytes = (s: string) => new TextEncoder().encode(s);

test("archiving adds a new entry, revises a changed one, and sends nothing when the bytes already match", () => {
  assert.deepEqual(planArchive(undefined, undefined, bytes("x")), { kind: "add" });
  assert.deepEqual(planArchive(entry, bytes("old"), bytes("new")), { kind: "revise", entryId: 4 });
  assert.deepEqual(planArchive(entry, bytes("same"), bytes("same")), { kind: "none", entryId: 4 });
});

test("an existing entry whose bytes could not be read is not re-sent blind", () => {
  assert.throws(() => planArchive(entry, undefined, bytes("x")), /could not be read/);
});
