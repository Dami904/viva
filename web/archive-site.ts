// The live site's view of Viva's round archive: the `rounds` collection of Viva's Morse publication on Sui mainnet,
// read with Sui GraphQL and the Walrus aggregator (src/archive.ts). The archive only says which rounds exist; every
// round shown is still checked against Arc and Walrus by the verifier, so a planted or edited entry is REFUSED.

import { ARCHIVE_COLLECTION, archiveName, type ArchiveEntry, type ArchiveList } from "../src/archive.js";
import type { BlobResult } from "../src/blob.js";
import { parseBundle, type Bundle } from "../src/bundle.js";

export const SITE_ARCHIVE = {
  /** Viva's Morse publication (slug `viva-exam`) on Sui mainnet. */
  publication: "0xcd97c8be54426248a891f7ef27788c63eaf46959802487e07f2ebb48d6b0f48f",
  collection: ARCHIVE_COLLECTION,
  graphql: "https://graphql.mainnet.sui.io/graphql",
  aggregator: "https://aggregator.walrus-mainnet.walrus.space",
  explorer: "https://suiscan.xyz/mainnet/object",
} as const;

export interface ArchivedRound {
  entry: ArchiveEntry;
  bundle: Bundle;
}

export interface LoadedArchive {
  rounds: ArchivedRound[];
  /** Entries that aren't a bundle, or hold a different round than their name says. */
  skipped: number;
  /** Entries whose bytes Walrus couldn't serve just now. */
  unavailable: number;
  truncated: boolean;
}

/** Fetch and parse each listed entry. Nothing here throws for one bad entry. */
export async function loadArchive(list: Extract<ArchiveList, { state: "ok" }>, blobIds: Map<string, string>, readBlob: (id: string) => Promise<BlobResult>): Promise<LoadedArchive> {
  const out: LoadedArchive = { rounds: [], skipped: 0, unavailable: 0, truncated: list.truncated };
  for (const entry of list.entries) {
    const id = blobIds.get(entry.blobObjectId);
    if (!id) {
      out.unavailable++;
      continue;
    }
    const r = await readBlob(id);
    if (r.kind === "unavailable") {
      out.unavailable++;
      continue;
    }
    if (r.kind !== "ok") {
      out.skipped++;
      continue;
    }
    try {
      const bundle = parseBundle(new TextDecoder().decode(r.bytes));
      if (archiveName(bundle) !== entry.name) throw new Error("name and contents disagree");
      out.rounds.push({ entry, bundle });
    } catch {
      out.skipped++;
    }
  }
  return out;
}

export const roundKey = (b: { chainId: number; contract: string; roundId: string | number }) => `${b.chainId}:${b.contract.toLowerCase()}:${b.roundId}`;

/** Which built-in rounds are also on Morse (key -> entry), and which archived rounds the site doesn't have yet. */
export function mergeArchive(builtIn: { chainId: number; contract: string; roundId: string }[], archived: ArchivedRound[]) {
  const have = new Set(builtIn.map(roundKey));
  const onMorse = new Map<string, ArchiveEntry>();
  const add: ArchivedRound[] = [];
  for (const a of archived) {
    const k = roundKey(a.bundle);
    if (have.has(k)) onMorse.set(k, a.entry);
    else if (!add.some((x) => roundKey(x.bundle) === k)) add.push(a);
  }
  return { onMorse, add };
}
