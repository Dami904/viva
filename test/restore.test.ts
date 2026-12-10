// Restore against a fake Walrus.

import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import type { BlobResult } from "../src/blob.js";
import type { Bundle } from "../src/bundle.js";
import { ORIGINAL } from "../scripts/fixtures.js";
import { restore, storedFiles, type RestoreDeps } from "../src/restore-ops.js";

const original = JSON.parse(fs.readFileSync(ORIGINAL, "utf8")) as Bundle;
const bytesOf = (b: Bundle, id: string) => new Uint8Array(Buffer.from(b.blobs[id]!, "base64"));

function walrus(state: (id: string) => BlobResult["kind"], sameId = true) {
  const uploads: string[] = [];
  const d: RestoreDeps = {
    fetchBlob: async (id) => {
      const k = state(id);
      return k === "ok" ? { kind: "ok", bytes: bytesOf(original, id) } : k === "unavailable" ? { kind: "unavailable", why: "503" } : { kind: k } as BlobResult;
    },
    upload: async (_label, bytes) => {
      const id = storedFiles(original).find((f) => Buffer.from(bytesOf(original, f.blobId)).equals(Buffer.from(bytes)))!.blobId;
      uploads.push(id);
      return { blobId: sameId ? id : "other", hash: "0x" as never };
    },
  };
  return { d, uploads };
}

test("files still on Walrus are left alone", async () => {
  const w = walrus(() => "ok");
  assert.ok((await restore(w.d, original, { apply: true })).every((l) => l.status === "present"));
  assert.equal(w.uploads.length, 0);
});

test("gone files are only reported on a dry run, and uploaded with apply", async () => {
  const dry = walrus(() => "missing");
  assert.ok((await restore(dry.d, original, { apply: false })).every((l) => l.status === "would-restore"));
  assert.equal(dry.uploads.length, 0);
  const real = walrus(() => "missing");
  assert.ok((await restore(real.d, original, { apply: true })).every((l) => l.status === "restored"));
  assert.equal(real.uploads.length, storedFiles(original).length);
});

test("an outage is not a reason to upload", async () => {
  const w = walrus(() => "unavailable");
  assert.ok((await restore(w.d, original, { apply: true })).every((l) => l.status === "unreachable"));
  assert.equal(w.uploads.length, 0);
});

test("a copy that doesn't match the hash on Arc is never uploaded", async () => {
  const b = structuredClone(original);
  const id = storedFiles(b)[0]!.blobId;
  b.blobs[id] = Buffer.from("forged").toString("base64");
  const w = walrus(() => "missing");
  const lines = await restore(w.d, b, { apply: true });
  assert.equal(lines.find((l) => l.blobId === id)!.status, "bad-copy");
  assert.ok(!w.uploads.includes(id));
});

test("an upload that comes back under another ID is reported, not passed off as restored", async () => {
  const w = walrus(() => "missing", false);
  assert.ok((await restore(w.d, original, { apply: true })).every((l) => l.status === "restored-under-other-id" && l.newId === "other"));
});

test("no copy, nothing to do", async () => {
  const w = walrus(() => "missing");
  assert.ok((await restore(w.d, { ...original, blobs: {} }, { apply: true })).every((l) => l.status === "no-copy"));
  assert.equal(w.uploads.length, 0);
});
