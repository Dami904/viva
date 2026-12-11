// Viva's round archive: every finished round's bundle, published as an entry in the `rounds` collection of Viva's
// Morse publication on Sui. Read with Sui GraphQL and plain fetch, so the browser needs no Morse SDK.
//
// Failure modes (measured, docs/API_NOTES.md "Sui GraphQL"):
//  - GraphQL reports errors with HTTP 200 and an `errors` array. That, a non-200 status, or bad JSON is an outage
//    (ArchiveUnavailable), never an empty archive.
//  - A publication that doesn't exist reads as `null`; so does a missing collection. Both are "absent".
//  - Pages hold at most 50 rows. Listing stops after a fixed number of pages and says it was truncated.
// The archive only says which rounds exist. Each bundle is still checked against Arc and Walrus by the verifier.

/** The collection holding round bundles, apart from `posts` (FILES_COLLECTION), which holds each round's files. */
export const ARCHIVE_COLLECTION = "rounds";
const PAGE = 50;
const NAME = /^round-\d+-[0-9a-f]{8}-\d+$/;

export class ArchiveUnavailable extends Error {}

/** Sends one GraphQL query and returns its `data`. Throws ArchiveUnavailable on any outage. */
export type Gql = (query: string) => Promise<unknown>;

export interface ArchiveEntry {
  id: number;
  name: string;
  /** The public head revision. */
  revision: number;
  blobObjectId: string;
  contentType: string;
  author: string;
}

export type ArchiveList =
  | { state: "absent" }
  /** `unreadable`: names of round entries whose public head couldn't be used (encrypted, draft-only, malformed). */
  | { state: "ok"; entries: ArchiveEntry[]; truncated: boolean; unreadable: string[] };

/** `round-<chainId>-<first 8 hex of the contract>-<roundId>`: one entry per round, whatever its revisions. */
export function archiveName(b: { chainId: number; contract: string; roundId: number | string }): string {
  if (!/^[0-9]+$/.test(String(b.roundId)) || !/^0x[0-9a-fA-F]{40}$/.test(b.contract)) throw new Error("not a round: bad contract or round id");
  return `round-${b.chainId}-${b.contract.toLowerCase().slice(2, 10)}-${b.roundId}`;
}

/** A Walrus Blob object's `blob_id` (u256, decimal) as the aggregator's blob ID: 32 bytes little-endian, base64url. */
export function blobIdFromU256(dec: string): string {
  if (!/^[0-9]{1,78}$/.test(dec)) throw new Error(`not a blob_id: ${dec}`);
  let n = BigInt(dec);
  if (n >= 2n ** 256n) throw new Error(`blob_id out of range: ${dec}`);
  const b = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    b[i] = Number(n & 255n);
    n >>= 8n;
  }
  let bin = "";
  for (const x of b) bin += String.fromCharCode(x);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** A GraphQL response's `data`, or ArchiveUnavailable. */
export function gqlData(status: number, body: unknown): unknown {
  if (status !== 200) throw new ArchiveUnavailable(`Sui GraphQL answered HTTP ${status}`);
  if (typeof body !== "object" || body === null) throw new ArchiveUnavailable("Sui GraphQL sent something that isn't JSON");
  const r = body as { data?: unknown; errors?: { message?: string }[] };
  if (Array.isArray(r.errors) && r.errors.length > 0) throw new ArchiveUnavailable(`Sui GraphQL: ${r.errors.map((e) => e.message ?? "error").join("; ")}`);
  if (r.data === undefined || r.data === null) throw new ArchiveUnavailable("Sui GraphQL sent no data");
  return r.data;
}

const hexAddr = (a: string) => {
  if (!/^0x[0-9a-fA-F]{1,64}$/.test(a)) throw new Error(`not a Sui address: ${a}`);
  return a;
};

interface RawEntry {
  name?: unknown;
  public_head?: unknown;
  revisions?: { blob_ref?: { "@variant"?: unknown; pos0?: unknown }; content_type?: unknown; encrypted?: unknown; author?: unknown }[];
}

function toEntry(id: unknown, raw: RawEntry): ArchiveEntry | null {
  const n = Number(id);
  if (!Number.isSafeInteger(n) || typeof raw.name !== "string" || !NAME.test(raw.name)) return null;
  if (typeof raw.public_head !== "string" || !/^\d+$/.test(raw.public_head)) return null;
  const head = Number(raw.public_head);
  const rev = raw.revisions?.[head];
  if (!rev || rev.encrypted !== false || rev.blob_ref?.["@variant"] !== "Blob" || typeof rev.blob_ref.pos0 !== "string") return null;
  return { id: n, name: raw.name, revision: head, blobObjectId: rev.blob_ref.pos0, contentType: String(rev.content_type ?? ""), author: String(rev.author ?? "") };
}

/** Every round entry in `collection` of `publication`, in entry-id order. */
export async function listArchive(gql: Gql, publication: string, collection: string, maxPages = 4): Promise<ArchiveList> {
  const pub = (await gql(`{ object(address: "${hexAddr(publication)}") { asMoveObject { contents { json } } } }`)) as {
    object: { asMoveObject?: { contents?: { json?: { collections?: { contents?: { key?: string; value?: { entries?: { id?: string } } }[] } } } } } | null;
  };
  const cols = pub.object?.asMoveObject?.contents?.json?.collections?.contents;
  const table = cols?.find((c) => c.key === collection)?.value?.entries?.id;
  if (!table) return { state: "absent" };
  const entries: ArchiveEntry[] = [];
  const unreadable: string[] = [];
  let after: string | null = null;
  for (let page = 0; page < maxPages; page++) {
    const cursor: string = after ? `, after: ${JSON.stringify(after)}` : "";
    const d = (await gql(`{ address(address: "${hexAddr(table)}") { dynamicFields(first: ${PAGE}${cursor}) { pageInfo { hasNextPage endCursor } nodes { name { json } value { ... on MoveValue { json } } } } } }`)) as {
      address: { dynamicFields?: { pageInfo?: { hasNextPage?: boolean; endCursor?: string }; nodes?: { name?: { json?: unknown }; value?: { json?: RawEntry } }[] } } | null;
    };
    // The collection exists, so a missing listing is an outage. Reading it as "no entries" would let a caller
    // add an entry that is already there.
    const f = d.address?.dynamicFields;
    if (!f || !Array.isArray(f.nodes) || !f.pageInfo) throw new ArchiveUnavailable("Sui GraphQL returned no listing for the archive collection");
    for (const node of f.nodes) {
      const raw = node.value?.json;
      const e = raw ? toEntry(node.name?.json, raw) : null;
      if (e) entries.push(e);
      else if (typeof raw?.name === "string" && NAME.test(raw.name)) unreadable.push(raw.name);
    }
    const done = { state: "ok" as const, entries: entries.sort((a, b) => a.id - b.id), unreadable };
    if (!f.pageInfo.hasNextPage || !f.pageInfo.endCursor) return { ...done, truncated: false };
    after = f.pageInfo.endCursor;
  }
  return { state: "ok", entries: entries.sort((a, b) => a.id - b.id), truncated: true, unreadable };
}

/** Blob object id -> aggregator blob ID, in one query. Objects that are gone are left out. */
export async function readBlobIds(gql: Gql, objectIds: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (objectIds.length === 0) return out;
  const q = objectIds.map((id, i) => `o${i}: object(address: "${hexAddr(id)}") { asMoveObject { contents { json } } }`).join(" ");
  const d = (await gql(`{ ${q} }`)) as Record<string, { asMoveObject?: { contents?: { json?: { blob_id?: unknown } } } } | null>;
  objectIds.forEach((id, i) => {
    const blob = d[`o${i}`]?.asMoveObject?.contents?.json?.blob_id;
    if (typeof blob === "string") out.set(id, blobIdFromU256(blob));
  });
  return out;
}

export type ArchiveAction = { kind: "add" } | { kind: "revise"; entryId: number } | { kind: "none"; entryId: number };

/**
 * What archiving a bundle should do. An existing entry is only revised when its public bytes are known to differ:
 * if they could not be read, nothing is sent (re-run when the aggregator answers).
 */
export function planArchive(existing: ArchiveEntry | undefined, current: Uint8Array | undefined, next: Uint8Array): ArchiveAction {
  if (!existing) return { kind: "add" };
  if (!current) throw new Error(`entry ${existing.name} exists but its bytes could not be read; try again when Walrus answers`);
  const same = current.length === next.length && current.every((x, i) => x === next[i]);
  return same ? { kind: "none", entryId: existing.id } : { kind: "revise", entryId: existing.id };
}
