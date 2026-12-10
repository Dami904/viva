// Put a bundle's stored files back on Walrus after they expire or the testnet is wiped. Walrus gives the same
// bytes the same blob ID (measured, docs/API_NOTES.md), so a restored file answers to the ID already on Arc.
// Only files Walrus reports as gone are uploaded: an outage is not a reason to spend WAL.

import type { Hex } from "viem";
import type { BlobResult } from "./blob.js";
import type { Bundle } from "./bundle.js";
import { contentHash } from "./core.js";

export interface RestoreDeps {
  fetchBlob(blobId: string): Promise<BlobResult>;
  upload(label: string, bytes: Uint8Array): Promise<{ blobId: string; hash: Hex }>;
}

export type RestoreStatus =
  | "present" // on Walrus with the right bytes
  | "restored" // was gone, uploaded, same ID
  | "would-restore" // was gone; dry run
  | "restored-under-other-id" // uploaded, but Walrus gave another ID: the ID on Arc still won't resolve
  | "no-copy" // gone, and the bundle has no copy
  | "bad-copy" // the bundle's copy doesn't match the hash on Arc; never uploaded
  | "wrong-on-walrus" // Walrus serves other bytes for this ID; nothing to restore
  | "unreachable"; // Walrus couldn't be asked; try later

export interface RestoreLine {
  blobId: string;
  what: string;
  status: RestoreStatus;
  newId?: string;
}

export function storedFiles(b: Bundle): { blobId: string; hash: Hex; what: string }[] {
  return [
    ...b.sections.map((s, i) => ({ blobId: s.questionsBlobId, hash: s.questionsHash, what: `questions of section ${i}` })),
    ...b.sections.flatMap((s, i) => (s.opened ? [{ blobId: s.opened.reasonsBlobId, hash: s.reasonsHash, what: `reasons of section ${i}` }] : [])),
    ...b.entries.flatMap((e) => (e.opened ? [{ blobId: e.opened.transcriptBlobId, hash: e.opened.transcriptHash, what: `transcript of ${e.entrant}` }] : [])),
  ];
}

export async function restore(d: RestoreDeps, b: Bundle, opts: { apply: boolean }): Promise<RestoreLine[]> {
  const out: RestoreLine[] = [];
  for (const f of storedFiles(b)) {
    const line = (status: RestoreStatus, newId?: string) => out.push({ blobId: f.blobId, what: f.what, status, ...(newId ? { newId } : {}) });
    const net = await d.fetchBlob(f.blobId);
    if (net.kind === "ok") {
      line(contentHash(net.bytes) === f.hash ? "present" : "wrong-on-walrus");
      continue;
    }
    if (net.kind !== "missing") {
      line("unreachable");
      continue;
    }
    const copy = Object.hasOwn(b.blobs, f.blobId) ? b.blobs[f.blobId] : undefined;
    if (copy === undefined) {
      line("no-copy");
      continue;
    }
    const bytes = new Uint8Array(Buffer.from(copy, "base64"));
    if (contentHash(bytes) !== f.hash) {
      line("bad-copy");
      continue;
    }
    if (!opts.apply) {
      line("would-restore");
      continue;
    }
    const up = await d.upload(`restore-${f.blobId.slice(0, 8)}`, bytes);
    line(up.blobId === f.blobId ? "restored" : "restored-under-other-id", up.blobId === f.blobId ? undefined : up.blobId);
  }
  return out;
}
