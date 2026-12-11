// Reading rounds from Arc with any viem public client: the same code serves the CLI (src/evidence.ts) and the
// web page (web/main.ts), so both export and verify a round identically. No client is created here.

import { keccak256, parseEventLogs, type Address, type Hex, type PublicClient } from "viem";
import { abi } from "./abi.js";
import type { BlobResult } from "./blob.js";
import { toBase64, type Bundle } from "./bundle.js";
import { contentHash } from "./core.js";
import { assertNotAhead, buildChainPart, type ChainReader, type RoundEvent } from "./export-ops.js";
import type { EntryView, RoundView, SectionView } from "./round-ops.js";
import { verify, type Report, type VerifyDeps } from "./verify.js";

export interface Pin {
  address: Address;
  deployBlock: number;
  codeHash: Hex;
}

export function makeReader(client: PublicClient, contract: Address): ChainReader {
  const call = <T>(functionName: string, args: readonly unknown[], blockNumber: bigint) =>
    client.readContract({ address: contract, abi, functionName: functionName as never, args: args as never, blockNumber }) as Promise<T>;
  return {
    chainId: client.chain!.id,
    contract,
    events: async (fromBlock, toBlock) => {
      const logs = await client.getLogs({ address: contract, fromBlock, toBlock });
      return parseEventLogs({ abi, logs }) as unknown as RoundEvent[];
    },
    getRound: (id, b) => call<RoundView>("getRound", [id], b),
    getSections: (id, b) => call<SectionView[]>("getSections", [id], b),
    getEntry: (id, who, b) => call<EntryView>("getEntry", [id, who], b),
    claimable: (id, who, b) => call<bigint>("claimable", [id, who], b),
    roundCount: (b) => call<bigint>("roundCount", [], b),
  };
}

/** Where to start reading logs: a pinned deployment's block (current or retired) if it's that contract, else the
 *  bundle's word. */
export const startBlock = (pins: readonly Pin[], contract: Address, claimed: number) => {
  const known = pins.find((p) => p.address.toLowerCase() === contract.toLowerCase());
  return known ? BigInt(known.deployBlock) : BigInt(claimed);
};

/**
 * Read a round from Arc as of the latest block and attach a checked copy of every stored file. `localCopy` is a
 * fallback for files Walrus doesn't serve (the CLI looks in its own upload folder; the page has none).
 */
export async function exportWith(
  client: PublicClient,
  pin: Pin,
  roundId: bigint,
  fetchBlob: (id: string) => Promise<BlobResult>,
  localCopy: (hash: Hex) => Uint8Array | null = () => null,
  warn: (msg: string) => void = () => {},
): Promise<Bundle> {
  const asOf = await client.getBlockNumber();
  const part = await buildChainPart(makeReader(client, pin.address), roundId, BigInt(pin.deployBlock), asOf);
  const wanted: [string, Hex][] = [
    ...part.sections.map((s) => [s.questionsBlobId, s.questionsHash] as [string, Hex]),
    ...part.sections.flatMap((s) => (s.opened ? [[s.opened.reasonsBlobId, s.reasonsHash] as [string, Hex]] : [])),
    ...part.entries.flatMap((e) => (e.opened ? [[e.opened.transcriptBlobId, e.opened.transcriptHash] as [string, Hex]] : [])),
  ];
  const blobs: Record<string, string> = {};
  for (const [id, hash] of wanted) {
    const net = await fetchBlob(id);
    let bytes = net.kind === "ok" && contentHash(net.bytes) === hash ? net.bytes : null;
    if (!bytes) {
      const local = localCopy(hash);
      if (local && contentHash(local) === hash) bytes = local;
    }
    if (bytes) blobs[id] = toBase64(bytes);
    else warn(`no copy of blob ${id} (Walrus: ${net.kind}); the bundle will rely on Walrus for it`);
  }
  return { ...part, blobs };
}

/**
 * Remembers successful reads, so checking several edits of one round reads Arc and Walrus once. Only safe for reads
 * whose answer can't change: Arc's record as of a fixed past block, and content-addressed files. A failed read is
 * forgotten at once, so an outage never sticks and is retried by the next check.
 */
export type Memo = Map<string, Promise<unknown>>;
export function memo<T>(cache: Memo | undefined, key: string, read: () => Promise<T>): Promise<T> {
  if (!cache) return read();
  const hit = cache.get(key) as Promise<T> | undefined;
  if (hit) return hit;
  const p = read();
  cache.set(key, p);
  p.catch(() => cache.get(key) === p && cache.delete(key));
  return p;
}

export function verifyWith(
  client: PublicClient,
  pin: Pin,
  input: unknown,
  fetchBlob: (id: string) => Promise<BlobResult>,
  cache?: Memo,
  retired: readonly Pin[] = [],
): Promise<Report> {
  return verify(input, verifyDepsWith(client, pin, fetchBlob, cache, retired));
}

/** The live dependencies verifyWith checks a bundle with. Exported so its wiring is tested. */
export function verifyDepsWith(
  client: PublicClient,
  pin: Pin,
  fetchBlob: (id: string) => Promise<BlobResult>,
  cache?: Memo,
  retired: readonly Pin[] = [],
): VerifyDeps {
  return {
    pinnedCodeHash: pin.codeHash,
    pinnedAddress: pin.address,
    retired,
    readChain: async (b) => {
      const start = startBlock([pin, ...retired], b.contract, b.createdBlock);
      const key = `chain|${b.contract.toLowerCase()}|${b.roundId}|${start}|${b.asOfBlock}`;
      return structuredClone(await memo(cache, key, async () => {
        assertNotAhead(BigInt(b.asOfBlock), await client.getBlockNumber());
        return buildChainPart(makeReader(client, b.contract), BigInt(b.roundId), start, BigInt(b.asOfBlock));
      }));
    },
    codeHash: (b) => memo(cache, `code|${b.contract.toLowerCase()}|${b.asOfBlock}`, async () =>
      keccak256((await client.getCode({ address: b.contract, blockNumber: BigInt(b.asOfBlock) })) ?? "0x")),
    // Only a served file is remembered: "missing" or "unavailable" is asked again next time.
    fetchBlob: async (id) => {
      const r = await memo(cache, `blob|${id}`, async () => {
        const got = await fetchBlob(id);
        if (got.kind !== "ok") throw Object.assign(new Error("not served"), { got });
        return got;
      }).catch((e: { got?: BlobResult }) => {
        if (e.got) return e.got;
        throw e;
      });
      return r.kind === "ok" ? { kind: "ok", bytes: r.bytes.slice() } : r;
    },
  };
}
