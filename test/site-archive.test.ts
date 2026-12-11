// The live site lists rounds from Viva's Morse archive as well as its built-in examples.

import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { archiveName, type ArchiveEntry } from "../src/archive.js";
import { loadArchive, mergeArchive, roundKey, SITE_ARCHIVE } from "../web/archive-site.js";

const text = fs.readFileSync("examples/mainnet-round-1.bundle.json", "utf8");
const b = JSON.parse(text) as { chainId: number; contract: string; roundId: string };
const e = (id: number, name: string): ArchiveEntry => ({ id, name, revision: 0, blobObjectId: `0x${id}`, contentType: "application/json", author: "0xa" });

test("the archive the site reads is Viva's mainnet publication, rounds collection", () => {
  assert.equal(SITE_ARCHIVE.collection, "rounds");
  assert.match(SITE_ARCHIVE.publication, /^0x[0-9a-f]{64}$/);
  assert.match(SITE_ARCHIVE.graphql, /^https:\/\/graphql\.mainnet\.sui\.io\//);
  assert.match(SITE_ARCHIVE.aggregator, /walrus-mainnet/);
});

test("each archived round is parsed; one whose name doesn't match its contents, or that isn't a bundle, is skipped", async () => {
  const r = await loadArchive(
    { state: "ok", truncated: false, unreadable: [], entries: [e(1, archiveName(b)), e(2, "round-5042-4fea87fc-9"), e(3, "round-5042-4fea87fc-2")] },
    new Map([["0x1", "B1"], ["0x2", "B2"], ["0x3", "B3"]]),
    async (id) => (id === "B3" ? { kind: "ok", bytes: new TextEncoder().encode("{\"nope\":1}") } : { kind: "ok", bytes: new TextEncoder().encode(text) }),
  );
  assert.equal(r.rounds.length, 1);
  assert.equal(r.rounds[0]!.entry.id, 1);
  assert.equal(r.skipped, 2);
});

test("an archived round the site already has is marked as on Morse, not shown twice; a new one is added", () => {
  const builtIn = [{ chainId: 5042, contract: b.contract, roundId: "1" }];
  const other = { ...JSON.parse(text), roundId: "2" };
  const m = mergeArchive(builtIn, [{ entry: e(1, "x"), bundle: JSON.parse(text) }, { entry: e(4, "y"), bundle: other }]);
  assert.deepEqual([...m.onMorse.keys()], [roundKey(builtIn[0]!)]);
  assert.deepEqual(m.add.map((r) => r.bundle.roundId), ["2"]);
});

test("an unreachable blob is counted as unavailable, not as a bad entry", async () => {
  const r = await loadArchive({ state: "ok", truncated: false, unreadable: [], entries: [e(1, archiveName(b))] }, new Map([["0x1", "B1"]]), async () => ({ kind: "unavailable", why: "HTTP 503" }));
  assert.equal(r.rounds.length, 0);
  assert.equal(r.unavailable, 1);
  assert.equal(r.skipped, 0);
});
