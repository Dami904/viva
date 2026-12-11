// Walrus storage rules, with the network and the Morse CLI injected so every path is tested offline.
// src/walrus.ts wires in the real ones.
//
// Failure modes (measured, docs/API_NOTES.md):
//  - An upload is two steps (store on Walrus, register on Sui). A failed or timed-out command may have stored
//    the blob anyway. That is harmless: the same bytes always get the same blob ID, so running the upload again
//    gives the same answer and at worst pays twice. Nothing here repeats an upload automatically.
//  - A read can fail three ways: the blob is not there (404), the ID is malformed (400), or the service can't
//    say (anything else, including a timeout). Only the first is "missing".

import fs from "node:fs";
import path from "node:path";
import type { Hex } from "viem";
import { classifyBlobResponse, type BlobResult } from "./blob.js";
import { contentHash } from "./core.js";
import { errorInfo, log } from "./log.js";
import { durableWrite } from "./private-state.js";

export interface HttpResponse {
  status: number;
  bytes(): Promise<Uint8Array>;
  text(): Promise<string>;
}

/** The Morse collection that holds every file a round stores (questions, reasons, transcripts, envelopes). */
export const FILES_COLLECTION = "posts";

/**
 * Arguments for `morse … entry add`. The network is named explicitly: without it Morse uses whichever profile is
 * active, and a profile switched to mainnet would spend real WAL on uploads this app can never use. The collection
 * is named too: `morse collection create` makes the new collection active, which would otherwise redirect uploads.
 */
export function morseAddArgs(network: string, name: string, file: string, contentType: string, epochs: string): string[] {
  return ["--json", "--network", network, "--profile", morseProfile(network), "entry", "add", name, "-f", file, "--content-type", contentType, "--epochs", epochs, "-C", FILES_COLLECTION];
}

/**
 * Viva's own Morse profile for a network: `morse config add viva-mainnet --network mainnet`. It holds that network's
 * publication and collection (nothing carries over between networks), and its name can't collide with Morse's
 * default profile or another project's.
 */
export function morseProfile(network: string): string {
  return `viva-${network}`;
}

export interface StorageDeps {
  /** GET a URL. May throw (network error, timeout). */
  get(url: string): Promise<HttpResponse>;
  /** Run `morse --json entry add …` and return its stdout. Throws on a non-zero exit or a timeout. */
  morseAdd(name: string, file: string, contentType: string): Promise<string>;
  aggregator: string;
  /** The Walrus network uploads must land on. An upload Morse reports elsewhere is refused. */
  network: string;
  /** Where saved copies, the upload index and pending markers live. */
  dir: string;
  sleep(ms: number): Promise<void>;
}

/** Turn a read result into the expected bytes, or a precise error. An outage never reads as "missing". */
export function checkBlob(r: BlobResult, expected: Hex, what: string): Uint8Array {
  if (r.kind === "unavailable") throw new Error(`${what}: storage could not be reached (${r.why}). Try again later.`);
  if (r.kind === "missing") throw new Error(`${what}: Walrus says this blob does not exist`);
  if (r.kind === "invalid") throw new Error(`${what}: the blob ID recorded is not a valid Walrus ID`);
  const got = contentHash(r.bytes);
  if (got !== expected) throw new Error(`${what}: the stored bytes hash to ${got}, but Arc recorded ${expected}`);
  return r.bytes;
}

interface UploadRecord {
  blobId: string;
  bytes: number;
  uploadedAt: string;
  suiDigest?: string;
}

export function makeStorage(d: StorageDeps) {
  const indexFile = path.join(d.dir, "index.json");
  const blobUrl = (blobId: string) => `${d.aggregator}/v1/blobs/${blobId}`;

  /** One read attempt. Never throws for a network problem: that is `unavailable`. */
  async function fetchOnce(blobId: string): Promise<BlobResult> {
    try {
      const res = await d.get(blobUrl(blobId));
      if (res.status === 200) return { kind: "ok", bytes: await res.bytes() };
      const body = await res.text();
      const kind = classifyBlobResponse(res.status, body);
      if (kind === "missing" || kind === "invalid") return { kind };
      return { kind: "unavailable", why: `HTTP ${res.status}: ${body.slice(0, 120)}` };
    } catch (err) {
      return { kind: "unavailable", why: String(errorInfo(err).errorMessage) };
    }
  }

  /** Read a blob. Reads have no side effects, so only an `unavailable` answer is tried again. */
  async function fetchBlob(blobId: string, attempts = 3): Promise<BlobResult> {
    let last: BlobResult = { kind: "unavailable", why: "not tried" };
    for (let i = 0; i < attempts; i++) {
      last = await fetchOnce(blobId);
      if (last.kind !== "unavailable") return last;
      log("warn", "blob read unavailable", { blobId, attempt: i + 1, why: last.why });
      if (i + 1 < attempts) await d.sleep(1500 * (i + 1));
    }
    return last;
  }

  const fetchVerified = async (blobId: string, expected: Hex, what: string) => checkBlob(await fetchBlob(blobId), expected, what);

  function readIndex(): Record<string, UploadRecord> {
    if (!fs.existsSync(indexFile)) return {};
    try {
      return JSON.parse(fs.readFileSync(indexFile, "utf8"));
    } catch (err) {
      // Only a cache of earlier uploads: losing it costs a repeat upload, never correctness.
      log("warn", "upload index unreadable; treating it as empty", { indexFile, ...errorInfo(err) });
      return {};
    }
  }

  function writeIndex(index: Record<string, UploadRecord>): void {
    const tmp = `${indexFile}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(index, null, 2) + "\n");
    fs.renameSync(tmp, indexFile);
  }

  /** Keep the exact bytes locally under their hash. This copy is what `restore` re-uploads if Walrus loses it. */
  function saveLocal(bytes: Uint8Array): { hash: Hex; file: string } {
    fs.mkdirSync(d.dir, { recursive: true });
    const hash = contentHash(bytes);
    const file = path.join(d.dir, `${hash}.bin`);
    // A copy torn by a crash would be trusted forever, so an existing copy is checked and replaced if wrong.
    if (fs.existsSync(file) && contentHash(new Uint8Array(fs.readFileSync(file))) === hash) return { hash, file };
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, bytes);
    fs.renameSync(tmp, file);
    return { hash, file };
  }

  /** Uploads that started and never finished: their outcome is unknown until the blob is seen. */
  function pending(): { file: string; hash?: string; name?: string; startedAt?: string; unreadable?: boolean }[] {
    if (!fs.existsSync(d.dir)) return [];
    return fs
      .readdirSync(d.dir)
      .filter((f) => f.startsWith("pending-"))
      .map((f) => {
        try {
          return { file: f, ...JSON.parse(fs.readFileSync(path.join(d.dir, f), "utf8")) };
        } catch {
          return { file: f, unreadable: true };
        }
      });
  }

  /**
   * Store bytes on Walrus and return the blob ID, after reading them back and checking the hash.
   * If these exact bytes were uploaded before and are still readable, the earlier blob ID is returned.
   */
  async function upload(label: string, bytes: Uint8Array, contentType = "application/json"): Promise<{ blobId: string; hash: Hex }> {
    const { hash, file } = saveLocal(bytes);
    const known = readIndex()[hash];
    if (known) {
      const there = await fetchOnce(known.blobId);
      if (there.kind === "ok" && contentHash(there.bytes) === hash) return { blobId: known.blobId, hash };
      log("warn", "known blob not readable; uploading again", { label, hash, blobId: known.blobId, state: there.kind });
    }

    const started = Date.now();
    const name = `viva-${label}-${hash.slice(2, 14)}-${started}`;
    // One marker per attempt, so an earlier attempt that may have stored the blob stays on record.
    const marker = path.join(d.dir, `pending-${hash}-${started}.json`);
    // Written before the upload starts: if this process dies mid-upload, the attempt is still on record.
    durableWrite(marker, JSON.stringify({ hash, name, label, startedAt: new Date().toISOString() }) + "\n", "wx");
    log("info", "upload starting", { label, name, hash, bytes: bytes.length });

    let out: { blobId?: string; digest?: string; network?: string };
    try {
      const stdout = await d.morseAdd(name, file, contentType);
      out = JSON.parse(stdout.slice(stdout.indexOf("{")));
    } catch (err) {
      const stderr = String((err as { stderr?: string }).stderr ?? "").slice(-400);
      const profile = morseProfile(d.network);
      log("error", "upload failed or timed out; it may still have been stored", {
        label, name, hash, network: d.network, profile, stderr, ...errorInfo(err),
      });
      // Measured 11 Dec 2026: with no publication for the network, Morse 0.14.0 exits 1 and prints nothing.
      const hint = stderr.trim()
        ? ""
        : ` Morse printed nothing, which usually means setup: check that \`morse config list\` has a profile named ${profile} ` +
          `on ${d.network} with a publication and a "posts" collection.`;
      throw new Error(`upload of ${label} did not complete. Running the command again is safe: the same bytes get the same blob ID.${hint}`, {
        cause: err,
      });
    }
    if (!out.blobId) throw new Error(`upload of ${label}: Morse returned no blob ID`);
    if (out.network === undefined) {
      log("warn", "Morse output names no network; trusting the --network flag", { label, name, hash, blobId: out.blobId, expected: d.network });
    } else if (out.network.toLowerCase() !== d.network.toLowerCase()) {
      // WAL was spent on the wrong network. Keep a record that a later good upload of the same bytes won't erase
      // (success clears pending-* markers, not wrong-network-* records).
      const record = path.join(d.dir, `wrong-network-${hash}-${started}.json`);
      const info = { label, name, hash, blobId: out.blobId, suiDigest: out.digest, network: out.network, expected: d.network, pending: marker };
      durableWrite(record, JSON.stringify({ ...info, digest: out.digest, at: new Date().toISOString() }) + "\n", "wx");
      log("error", "upload landed on the wrong network", { ...info, record });
      throw new Error(
        `upload of ${label}: Morse stored blob ${out.blobId} (tx ${out.digest ?? "unknown"}) on ${out.network}, not ${d.network}, ` +
          `so WAL was spent there. Not recorded. Check MORSE_NETWORK and \`morse config\`, and that your Morse version honours --network. ` +
          `Running the command again is safe: the same bytes get the same blob ID.`,
      );
    }

    // Do not hand out a blob ID until the bytes can be read back and match.
    let seen: BlobResult = { kind: "unavailable", why: "not tried" };
    for (let i = 0; i < 8; i++) {
      seen = await fetchOnce(out.blobId);
      if (seen.kind === "ok") break;
      await d.sleep(3000);
    }
    if (seen.kind !== "ok") {
      log("error", "uploaded blob could not be read back", { label, blobId: out.blobId, state: seen.kind, why: "why" in seen ? seen.why : undefined });
      throw new Error(`upload of ${label}: blob ${out.blobId} was stored but could not be read back (${seen.kind})`);
    }
    if (contentHash(seen.bytes) !== hash) {
      log("error", "uploaded blob reads back different bytes", { label, blobId: out.blobId, hash });
      throw new Error(`upload of ${label}: blob ${out.blobId} reads back different bytes`);
    }

    const index = readIndex();
    index[hash] = { blobId: out.blobId, bytes: bytes.length, uploadedAt: new Date().toISOString(), suiDigest: out.digest };
    writeIndex(index);
    for (const f of fs.readdirSync(d.dir).filter((f) => f.startsWith(`pending-${hash}-`))) fs.rmSync(path.join(d.dir, f), { force: true });
    log("info", "upload stored and read back", { label, hash, blobId: out.blobId, suiDigest: out.digest });
    return { blobId: out.blobId, hash };
  }

  return { blobUrl, fetchOnce, fetchBlob, fetchVerified, upload, saveLocal, pending };
}
