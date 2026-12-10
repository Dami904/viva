// The transaction journal.
//
// Every state-changing call is written here BEFORE it is sent, with the hash of the already-signed transaction.
// So after a crash, a timeout or a lost response there is always something to reconcile against:
//
//   PENDING    recorded, nothing sent yet
//   SENT       signed and handed to the RPC; outcome not yet known
//   CONFIRMED  a receipt with status success
//   FAILED     positive proof it did not happen: a simulation revert, a reverted receipt, or its nonce was
//              used by another transaction
//   UNKNOWN    anything else (timeout, RPC error after signing). Not a failure. Never re-send blindly.

import fs from "node:fs";
import path from "node:path";
import { network } from "./network.js";

export type Status = "PENDING" | "SENT" | "CONFIRMED" | "FAILED" | "UNKNOWN";

export interface JournalRecord {
  id: string;
  createdAt: string;
  updatedAt: string;
  status: Status;
  /** The chain the record belongs to. Missing on records made before mainnet support: those are testnet's. */
  chainId?: number;
  /** What was attempted, e.g. "commit". */
  action: string;
  from: string;
  to: string | null;
  nonce?: number;
  hash?: string;
  blockNumber?: number;
  /** Set when a confirmed transaction created a contract. */
  contractAddress?: string;
  /** The signed transaction bytes. Public once broadcast; kept so the identical transaction can be re-sent. */
  serialized?: string;
  /** Why it is FAILED or UNKNOWN. */
  reason?: string;
  meta?: Record<string, unknown>;
}

/** Thrown when a wallet already has a transaction whose outcome is open. Reconcile before sending another. */
export class OpenRecordError extends Error {
  constructor(public readonly blocking: JournalRecord) {
    super(
      `${blocking.from} has an open transaction (${blocking.id}, ${blocking.status}` +
        `${blocking.hash ? `, ${blocking.hash}` : ""}). Run \`pnpm viva reconcile\` before sending another.`,
    );
    this.name = "OpenRecordError";
  }
}

export const LEGACY_CHAIN_ID = 5042002;

/** The chain a record belongs to. */
export const recordChainId = (r: JournalRecord) => r.chainId ?? LEGACY_CHAIN_ID;

export function sealedHome(): string {
  const n = network();
  const set = process.env.SEALED_HOME;
  if (set && n.name === "mainnet" && path.basename(path.resolve(set)) !== "mainnet") {
    throw new Error(`on mainnet, SEALED_HOME must be a folder named "mainnet" (got ${set}), so testnet and mainnet journals never mix`);
  }
  return set || n.home(process.cwd());
}

const file = () => path.join(sealedHome(), "journal.json");

export function readJournal(): JournalRecord[] {
  try {
    return JSON.parse(fs.readFileSync(file(), "utf8")) as JournalRecord[];
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new Error(`the journal at ${file()} is unreadable; fix or move it before sending anything`, { cause: err });
  }
}

function write(records: JournalRecord[]): void {
  const tmp = `${file()}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(records, null, 2) + "\n");
  fs.renameSync(tmp, file()); // atomic: a crash leaves the old file or the new one, never half of each
}

const LOCK_WAIT_MS = 5_000;
const LOCK_STALE_MS = 30_000;
const pause = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * Run one read-modify-write with an exclusive lock file, so two processes (say a send and a reconcile) can't
 * overwrite each other's update. A lock left by a dead process is taken over after 30 seconds.
 */
function locked<T>(fn: () => T): T {
  fs.mkdirSync(sealedHome(), { recursive: true });
  const lock = `${file()}.lock`;
  const token = `${process.pid}-${crypto.randomUUID()}`;
  const deadline = Date.now() + LOCK_WAIT_MS;
  for (;;) {
    try {
      fs.writeFileSync(lock, token, { flag: "wx" });
      break;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      let seen: string;
      let age: number;
      try {
        seen = fs.readFileSync(lock, "utf8");
        age = Date.now() - fs.statSync(lock).mtimeMs;
      } catch {
        continue; // the holder just released it
      }
      if (age > LOCK_STALE_MS) {
        // Take a dead process's lock over, but only if it is still the same lock that was judged stale: a
        // waiter that got here first may already hold a fresh one. This narrows the race; it does not remove it.
        try {
          if (fs.readFileSync(lock, "utf8") === seen) fs.rmSync(lock, { force: true });
        } catch {
          // already gone
        }
        continue;
      }
      if (Date.now() > deadline) throw new Error(`the journal is locked by another process (${lock})`, { cause: err });
      pause(25);
    }
  }
  try {
    return fn();
  } finally {
    // Release only our own lock. If this process stalled past the stale limit, the lock now belongs to another.
    try {
      if (fs.readFileSync(lock, "utf8") === token) fs.rmSync(lock, { force: true });
    } catch {
      // already gone
    }
  }
}

const isOpen = (r: JournalRecord) => r.status === "PENDING" || r.status === "SENT" || r.status === "UNKNOWN";

/**
 * Add a PENDING record. Refuses when the same wallet already has an open record, because a second transaction
 * sent while the first is undecided could make a transfer, an approval or a deployment happen twice.
 */
export function createRecord(rec: Omit<JournalRecord, "createdAt" | "updatedAt" | "status">): JournalRecord {
  return locked(() => {
    const records = readJournal();
    if (records.some((r) => r.id === rec.id)) throw new Error(`journal id ${rec.id} already exists`);
    const chainId = network().chainId;
    const blocking = records.find(
      (r) => isOpen(r) && recordChainId(r) === chainId && r.from.toLowerCase() === rec.from.toLowerCase(),
    );
    if (blocking) throw new OpenRecordError(blocking);
    const now = new Date().toISOString();
    const full: JournalRecord = { ...rec, chainId, status: "PENDING", createdAt: now, updatedAt: now };
    records.push(full);
    write(records);
    return full;
  });
}

/**
 * Change a record. With `onlyIfStatus`, the change is applied only when the record still has one of those
 * statuses, checked inside the lock; otherwise the record is returned untouched. Reconcile uses this so a
 * verdict worked out from an older read can't overwrite what the sender has since recorded.
 */
export function updateRecord(id: string, patch: Partial<JournalRecord>, onlyIfStatus?: Status[]): JournalRecord {
  return tryUpdateRecord(id, patch, onlyIfStatus).record;
}

/** Like updateRecord, and also says whether the change was applied. */
export function tryUpdateRecord(
  id: string,
  patch: Partial<JournalRecord>,
  onlyIfStatus?: Status[],
): { record: JournalRecord; applied: boolean } {
  return locked(() => {
    const records = readJournal();
    const i = records.findIndex((r) => r.id === id);
    if (i < 0) throw new Error(`no journal record ${id}`);
    if (onlyIfStatus && !onlyIfStatus.includes(records[i]!.status)) return { record: records[i]!, applied: false };
    records[i] = { ...records[i]!, ...patch, id, updatedAt: new Date().toISOString() };
    write(records);
    return { record: records[i]!, applied: true };
  });
}

/** Records whose outcome is still open. */
/** Open records of the chain this run is on. Another chain's records are never reconciled or re-sent here. */
export function unresolved(): JournalRecord[] {
  const chainId = network().chainId;
  return readJournal().filter((r) => isOpen(r) && recordChainId(r) === chainId);
}

export interface ChainFacts {
  /** The receipt, or null when the chain has none for the hash. */
  receipt: { status: "success" | "reverted"; blockNumber: number; contractAddress?: string | null } | null;
  /** The sender's next nonce in the latest block. Must be read BEFORE the receipt (see reconcileWith). */
  nextNonce: number;
  /** How long ago the record was created. */
  ageMs: number;
}

/** A record younger than this is never declared FAILED for lack of a receipt: a node may simply be behind. */
export const SETTLE_AFTER_MS = 180_000;

type Verdict = Pick<JournalRecord, "status" | "reason" | "blockNumber" | "contractAddress">;

/**
 * Decide a record's status from what the chain says. Pure, so it can be tested without a network.
 * A missing receipt is a failure only when the nonce has moved past the transaction's own nonce (so it can
 * never be mined) AND the record is old enough that a lagging node is not the explanation.
 */
export function classify(rec: JournalRecord, facts: ChainFacts, settleAfterMs = SETTLE_AFTER_MS): Verdict {
  if (facts.receipt) {
    const base = { blockNumber: facts.receipt.blockNumber };
    return facts.receipt.status === "success"
      ? { ...base, status: "CONFIRMED", reason: undefined, contractAddress: facts.receipt.contractAddress ?? undefined }
      : { ...base, status: "FAILED", reason: "reverted on-chain" };
  }
  const young = facts.ageMs < settleAfterMs;
  if (rec.hash === undefined) {
    return young
      ? { status: rec.status, reason: "not signed yet; another process may still be sending it" }
      : { status: "FAILED", reason: "never signed, so never sent" };
  }
  if (rec.nonce !== undefined && facts.nextNonce > rec.nonce) {
    return young
      ? { status: "UNKNOWN", reason: `nonce ${rec.nonce} is used but no receipt is visible yet; check again later` }
      : { status: "FAILED", reason: `nonce ${rec.nonce} was used by another transaction` };
  }
  return { status: "UNKNOWN", reason: "no receipt yet; the transaction may still be mined" };
}
