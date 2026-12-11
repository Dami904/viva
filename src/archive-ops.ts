// `viva archive <bundle.json>`: publish a round's bundle as an entry in the `rounds` collection of Viva's Morse
// publication, so anyone can find every round through Morse and Sui. Dependencies are injected; src/archive-live.ts
// wires the real ones.
//
// Failure modes (docs/API_NOTES.md):
//  - `morse entry add` is two steps (Walrus, then Sui) and a timeout says nothing about either. So a pending marker
//    is written to disk before Morse runs, and while it stands a re-run sends nothing until the entry is visible
//    with these exact bytes. A timeout is never re-sent blind.
//  - Sui GraphQL can lag; confirmation polls a few times, then reports "sent, not yet visible" with the digest.
//  - A Morse reply naming another network means real tokens went somewhere unusable: refused, and the marker stays.

import fs from "node:fs";
import { ARCHIVE_COLLECTION, ArchiveUnavailable, archiveName, listArchive, planArchive, readBlobIds, type ArchiveEntry, type Gql } from "./archive.js";
import type { BlobResult } from "./blob.js";
import { parseBundle } from "./bundle.js";
import { errorInfo, log } from "./log.js";
import { durableWrite } from "./private-state.js";
import { morseProfile } from "./storage.js";

export interface ArchiveOpsDeps {
  /** The Walrus/Sui network the archive lives on. */
  network: string;
  epochs: string;
  gql: Gql;
  /** Viva's Morse publication id on that network. */
  publication(): Promise<string>;
  readBlob(blobId: string): Promise<BlobResult>;
  /** Run the Morse CLI with these arguments and return stdout. Throws on a non-zero exit or a timeout. */
  morse(args: string[]): Promise<string>;
  pendingFile: string;
  sleep(ms: number): Promise<void>;
  confirmTries?: number;
}

export interface ArchiveResult {
  status: "added" | "revised" | "unchanged" | "sent-unconfirmed";
  name: string;
  entryId?: number;
  revision?: number;
  digest?: string;
}

type Pending = Record<string, { digest: string | null; network?: string; at: string }>;

function readPending(file: string): Pending {
  if (!fs.existsSync(file)) return {};
  try {
    const p = JSON.parse(fs.readFileSync(file, "utf8")) as unknown;
    if (typeof p !== "object" || p === null || Array.isArray(p)) throw new Error("not an object");
    return p as Pending;
  } catch (err) {
    throw new Error(`the archive marker file ${file} is unreadable (${(err as Error).message}); nothing sent. Check each name in it on Sui, then fix or delete it.`, { cause: err });
  }
}

/** Replace the marker file whole: written to a temporary file, flushed, then renamed over the old one. */
function writePending(file: string, p: Pending): void {
  const tmp = `${file}.${process.pid}.tmp`;
  durableWrite(tmp, JSON.stringify(p, null, 2) + "\n", "w");
  fs.renameSync(tmp, file);
}

const same = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

/** The entry named `name` and its public bytes, if both can be read. Throws ArchiveUnavailable on an outage. */
async function current(d: ArchiveOpsDeps, pub: string, name: string): Promise<{ entry?: ArchiveEntry; bytes?: Uint8Array }> {
  const list = await listArchive(d.gql, pub, ARCHIVE_COLLECTION, 20);
  if (list.state === "absent") {
    throw new Error(`Viva's Morse publication has no "${ARCHIVE_COLLECTION}" collection. Make it once with ` +
      `\`morse --profile ${morseProfile(d.network)} collection create ${ARCHIVE_COLLECTION}\`, then ` +
      `\`morse --profile ${morseProfile(d.network)} use ${pub} posts\` (creating a collection makes it the active one).`);
  }
  if (list.truncated) throw new Error("the archive has more entries than this command reads; nothing sent");
  if (list.unreadable.includes(name)) throw new Error(`an entry named ${name} exists but its public revision can't be read (encrypted, draft-only or malformed); nothing sent`);
  const entry = list.entries.find((e) => e.name === name);
  if (!entry) return {};
  const blobId = (await readBlobIds(d.gql, [entry.blobObjectId])).get(entry.blobObjectId);
  const r = blobId ? await d.readBlob(blobId) : undefined;
  return { entry, bytes: r?.kind === "ok" ? r.bytes : undefined };
}

export async function archiveBundle(d: ArchiveOpsDeps, file: string, text: string): Promise<ArchiveResult> {
  const b = parseBundle(text);
  const bytes = new TextEncoder().encode(text);
  const name = archiveName(b);
  const lock = `${d.pendingFile}.lock`;
  try {
    durableWrite(lock, String(process.pid), "wx");
  } catch {
    throw new Error(`another archive run holds ${lock}; if none is running, delete that file and run again`);
  }
  try {
    return await archiveLocked(d, file, bytes, name);
  } finally {
    fs.rmSync(lock, { force: true });
  }
}

async function archiveLocked(d: ArchiveOpsDeps, file: string, bytes: Uint8Array, name: string): Promise<ArchiveResult> {
  const pub = await d.publication();
  const pending = readPending(d.pendingFile);

  const now = await current(d, pub, name);
  if (pending[name]) {
    if (now.bytes && same(now.bytes, bytes)) {
      delete pending[name];
      writePending(d.pendingFile, pending);
      return { status: "unchanged", name, entryId: now.entry?.id, revision: now.entry?.revision };
    }
    const dg = pending[name]!.digest;
    throw new Error(`an earlier archive of ${name} (${dg ? `Sui digest ${dg}` : "no digest recorded"}) is not visible yet with these bytes; ` +
      `nothing sent. Check it on a Sui explorer; if it failed, remove "${name}" from ${d.pendingFile} and run again.`);
  }

  const plan = planArchive(now.entry, now.bytes, bytes);
  if (plan.kind === "none") return { status: "unchanged", name, entryId: plan.entryId, revision: now.entry?.revision };

  const common = ["-f", file, "--content-type", "application/json", "--epochs", d.epochs, "-P", pub, "-C", ARCHIVE_COLLECTION];
  const args = ["--json", "--network", d.network, "--profile", morseProfile(d.network),
    ...(plan.kind === "add" ? ["entry", "add", name] : ["revision", "publish-direct", String(plan.entryId)]), ...common];

  const at = new Date().toISOString();
  pending[name] = { digest: null, at };
  writePending(d.pendingFile, pending);
  log("info", "archive sending", { name, action: plan.kind });

  let stdout: string;
  try {
    stdout = await d.morse(args);
  } catch (err) {
    log("error", "archive outcome UNKNOWN: Morse failed or timed out", { name, action: plan.kind, pendingFile: d.pendingFile, ...errorInfo(err) });
    throw new Error(`Morse failed while archiving ${name}; it may or may not have stored it. The marker in ${d.pendingFile} stays, ` +
      `so a re-run checks Sui first and sends nothing until this is settled. (${errorInfo(err).errorMessage})`, { cause: err });
  }
  let out: { network?: string; digest?: string };
  try {
    out = JSON.parse(stdout) as { network?: string; digest?: string };
  } catch {
    log("error", "archive outcome UNKNOWN: Morse reply is not JSON", { name, stdout: stdout.slice(0, 500) });
    throw new Error(`Morse's reply for ${name} wasn't JSON; the marker in ${d.pendingFile} stays. Reply starts: ${stdout.slice(0, 200)}`);
  }
  pending[name] = { digest: out.digest ?? null, network: out.network, at };
  writePending(d.pendingFile, pending);
  if (out.network !== d.network) {
    log("error", "archive went to another network", { name, digest: out.digest, network: out.network, expected: d.network });
    throw new Error(`Morse reports the archive went to ${out.network}, not ${d.network} (digest ${out.digest}); marker kept in ${d.pendingFile}`);
  }
  log("info", "archive sent", { name, digest: out.digest });

  for (let i = 0; i < (d.confirmTries ?? 8); i++) {
    try {
      const seen = await current(d, pub, name);
      if (seen.bytes && same(seen.bytes, bytes)) {
        delete pending[name];
        writePending(d.pendingFile, pending);
        return { status: plan.kind === "add" ? "added" : "revised", name, entryId: seen.entry?.id, revision: seen.entry?.revision, digest: out.digest };
      }
    } catch (err) {
      // Already sent: whatever goes wrong while checking, keep the digest and report it as unconfirmed.
      log("warn", "archive confirm failed", { name, digest: out.digest, unavailable: err instanceof ArchiveUnavailable, ...errorInfo(err) });
    }
    await d.sleep(5_000);
  }
  log("warn", "archive sent but not yet visible", { name, digest: out.digest });
  return { status: "sent-unconfirmed", name, digest: out.digest };
}
