// One transaction, from journal entry to known outcome, and the reconciliation of open ones.
// No network code lives here: the chain is reached only through injected functions, so every ending can be
// tested offline.

import type { Hex } from "viem";
import {
  classify,
  createRecord,
  SETTLE_AFTER_MS,
  tryUpdateRecord,
  unresolved,
  updateRecord,
  type ChainFacts,
  type JournalRecord,
} from "./journal.js";
import { errorInfo, log } from "./log.js";
import { network } from "./network.js";

/** Arc testnet's chain ID. By default this client signs only for the chain of the network in src/network.ts. */
export const ARC_TESTNET_CHAIN_ID = 5042002;

/** Arc silently drops transactions priced under this (20 gwei). */
export const MIN_FEE_PER_GAS = 20_000_000_000n;

/** The transport setting for the one client that submits signed transactions: send once, never retry. */
export const SEND_ONCE_TRANSPORT = { retryCount: 0 } as const;

/** Thrown when a transaction was signed and sent but its outcome isn't known. Reconcile; do not re-send. */
export class UnknownOutcome extends Error {
  constructor(
    public readonly journalId: string,
    public readonly hash: Hex,
    why: string,
  ) {
    super(`outcome unknown for ${hash} (${why}). Run \`pnpm viva reconcile\` before trying again.`);
    this.name = "UnknownOutcome";
  }
}

/** Thrown when there is positive proof the action did not happen. Safe to fix the cause and try again. */
export class DefinitiveFailure extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "DefinitiveFailure";
  }
}

/** Throws unless the RPC is serving the expected chain. Guards against a mis-set ARC_RPC, mainnet included. */
export function assertChainId(actual: number, expected: number = network().chainId): void {
  if (actual !== expected) {
    throw new Error(`the RPC serves chain ${actual}, but this client only signs for chain ${expected}`);
  }
}

/** Gas a sweep reserves for its own USDC transfer: twice the 73,926 measured on Arc mainnet (11 Dec 2026). */
export const SWEEP_GAS_LIMIT = 150_000n;

/**
 * How much USDC (6 decimals) a wallet can send away and still pay for the transfer. Arc charges gas in USDC with
 * 18 decimals, from the same balance, so the reserve is rounded up to a whole 6-decimal unit. 0 if nothing is left.
 */
export function sweepAmount(balance: bigint, maxFeePerGas: bigint): bigint {
  const reserve = (SWEEP_GAS_LIMIT * maxFeePerGas + 10n ** 12n - 1n) / 10n ** 12n;
  return balance > reserve ? balance - reserve : 0n;
}

/**
 * Everything a sweep signs with: the amount, a fixed gas limit, and the same fees the reserve was sized from, so the
 * most the transfer can be charged always fits in what it leaves behind. null when the balance can't cover the fee.
 */
export function sweepRequest(
  balance: bigint,
  fees: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint },
): { amount: bigint; gas: bigint; maxFeePerGas: bigint; maxPriorityFeePerGas: bigint } | null {
  const amount = sweepAmount(balance, fees.maxFeePerGas);
  if (amount === 0n) return null;
  return { amount, gas: SWEEP_GAS_LIMIT, maxFeePerGas: fees.maxFeePerGas, maxPriorityFeePerGas: fees.maxPriorityFeePerGas };
}

/** Never price a transaction under Arc's floor, whatever the estimate says. */
export function floorFees(est: { maxFeePerGas: bigint; maxPriorityFeePerGas: bigint }, floor = MIN_FEE_PER_GAS) {
  const maxFeePerGas = est.maxFeePerGas > floor ? est.maxFeePerGas : floor;
  const maxPriorityFeePerGas = est.maxPriorityFeePerGas < maxFeePerGas ? est.maxPriorityFeePerGas : maxFeePerGas;
  return { maxFeePerGas, maxPriorityFeePerGas };
}

type MinimalReceipt = { status: "success" | "reverted"; blockNumber: bigint; contractAddress?: string | null };

export interface TxDeps<R extends MinimalReceipt> {
  getChainId(): Promise<number>;
  /** Estimate, fill and sign. Must not send anything. A revert in estimation throws here. */
  sign(): Promise<{ serialized: Hex; hash: Hex; nonce: number }>;
  /** Hand the signed bytes to the RPC once. Must not retry. */
  sendRaw(serialized: Hex): Promise<void>;
  /** Resolves with the receipt, or throws when none arrives in time. */
  waitForReceipt(hash: Hex): Promise<R>;
}

export interface TxInfo {
  action: string;
  from: string;
  to: string | null;
  meta?: Record<string, unknown>;
}

/** Update the journal; if that itself fails, say so loudly but keep the caller on its original path. */
function record(id: string, patch: Partial<JournalRecord>): void {
  try {
    updateRecord(id, patch);
  } catch (err) {
    log("error", "journal update failed", { id, wanted: patch.status, hash: patch.hash, ...errorInfo(err) });
  }
}

/**
 * Journal, sign, send and wait for one transaction.
 *
 * The hash is written to the journal before anything reaches the network. From then on every ending leaves a
 * record: CONFIRMED, FAILED, or UNKNOWN with a hash to reconcile. Nothing here retries a write, and a wallet
 * with an open record can't start another (createRecord throws OpenRecordError).
 */
export async function runTx<R extends MinimalReceipt>(deps: TxDeps<R>, info: TxInfo): Promise<R> {
  const { action } = info;
  const id = `${action}_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`;
  try {
    createRecord({ id, action, from: info.from, to: info.to, meta: info.meta ?? {} });
  } catch (err) {
    const blocking = (err as { blocking?: JournalRecord }).blocking;
    log("error", "transaction not started", {
      action,
      from: info.from,
      blockingId: blocking?.id,
      blockingHash: blocking?.hash,
      ...errorInfo(err),
    });
    throw err;
  }

  let serialized: Hex;
  let hash: Hex;
  try {
    assertChainId(await deps.getChainId());
    const signed = await deps.sign();
    serialized = signed.serialized;
    hash = signed.hash;
    // Unlike the later updates this one must succeed: without the hash on disk there is nothing to reconcile.
    updateRecord(id, { status: "SENT", hash, nonce: signed.nonce, serialized });
  } catch (err) {
    // Nothing was sent, so this is a definitive failure.
    const why = String(errorInfo(err).errorMessage ?? err);
    log("error", "transaction not sent", { id, action, from: info.from, ...errorInfo(err) });
    record(id, { status: "FAILED", reason: why });
    throw new DefinitiveFailure(`${action} was not sent: ${why}`, { cause: err });
  }

  try {
    await deps.sendRaw(serialized);
  } catch (err) {
    // The RPC may have accepted it before erroring. Only the chain can say.
    log("error", "send returned an error; outcome unknown", { id, action, hash, ...errorInfo(err) });
    record(id, { status: "UNKNOWN", reason: `send error: ${errorInfo(err).errorMessage ?? err}` });
    throw new UnknownOutcome(id, hash, "the RPC returned an error on send");
  }

  let receipt: R;
  try {
    receipt = await deps.waitForReceipt(hash);
  } catch (err) {
    log("error", "no receipt in time; outcome unknown", { id, action, hash, ...errorInfo(err) });
    record(id, { status: "UNKNOWN", reason: "no receipt in time" });
    throw new UnknownOutcome(id, hash, "no receipt in time");
  }

  const blockNumber = Number(receipt.blockNumber);
  if (receipt.status !== "success") {
    log("error", "transaction reverted", { id, action, hash, blockNumber });
    record(id, { status: "FAILED", reason: "reverted on-chain", blockNumber });
    throw new DefinitiveFailure(`${action} reverted on-chain (${hash})`);
  }
  log("info", "transaction confirmed", { id, action, hash, blockNumber });
  record(id, { status: "CONFIRMED", blockNumber, contractAddress: receipt.contractAddress ?? undefined });
  return receipt;
}

export interface ReconcileDeps {
  getChainId(): Promise<number>;
  /** The sender's next nonce in the latest block. */
  getNonce(from: string): Promise<number>;
  /** The receipt, or null when the chain has none. Must THROW on any other error: an outage is not "none". */
  getReceipt(hash: string): Promise<ChainFacts["receipt"]>;
}

/**
 * Settle every open journal record against the chain. Returns the records it looked at, with their new status.
 *
 * The nonce is read before the receipt. Read the other way round, a transaction mined between the two calls
 * would show "no receipt" and "nonce used", and be filed as FAILED though it succeeded. Before any FAILED by
 * nonce, the receipt is fetched a second time.
 */
export async function reconcileWith(deps: ReconcileDeps, now: number = Date.now()): Promise<JournalRecord[]> {
  // On the wrong chain every hash looks unmined, which would misfile records. Refuse first.
  assertChainId(await deps.getChainId());
  const out: JournalRecord[] = [];
  for (const rec of unresolved()) {
    const ageMs = now - Date.parse(rec.createdAt);
    let verdict;
    try {
      const nextNonce = await deps.getNonce(rec.from);
      const receipt = rec.hash ? await deps.getReceipt(rec.hash) : null;
      verdict = classify(rec, { receipt, nextNonce, ageMs });
      if (verdict.status === "FAILED" && !receipt && rec.hash) {
        const again = await deps.getReceipt(rec.hash);
        if (again) verdict = classify(rec, { receipt: again, nextNonce, ageMs });
      }
    } catch (err) {
      log("error", "reconcile lookup failed; record left as it was", { id: rec.id, hash: rec.hash, ...errorInfo(err) });
      throw err;
    }
    // Apply the verdict only if the record is still as it was read: a sender may have settled it meanwhile.
    const { record: updated, applied } = tryUpdateRecord(rec.id, verdict, [rec.status]);
    if (!applied) {
      log("warn", "record changed during reconcile; verdict not applied", { id: rec.id, now: updated.status });
      out.push(updated);
      continue;
    }
    log("info", "reconciled", {
      id: rec.id,
      from: rec.from,
      hash: rec.hash,
      was: rec.status,
      status: updated.status,
      reason: updated.reason,
    });
    out.push(updated);
  }
  return out;
}

/**
 * Send a stuck record's own signed bytes again. Safe to repeat: the bytes carry one nonce, so the transaction
 * can execute at most once. The record is left open; run reconcile afterwards to settle it.
 */
export async function rebroadcastWith(
  deps: Pick<TxDeps<never>, "getChainId" | "sendRaw">,
  id: string,
): Promise<JournalRecord> {
  assertChainId(await deps.getChainId());
  const rec = unresolved().find((r) => r.id === id);
  if (!rec) throw new Error(`${id} is not an open record`);
  if (!rec.serialized) throw new Error(`${id} has no signed transaction saved, so there is nothing to re-send`);
  try {
    await deps.sendRaw(rec.serialized as Hex);
    log("info", "rebroadcast accepted", { id, hash: rec.hash });
  } catch (err) {
    // "already known" and "nonce too low" land here too. Either way only reconcile can say what happened.
    log("warn", "rebroadcast returned an error; run reconcile", { id, hash: rec.hash, ...errorInfo(err) });
  }
  return rec;
}

/**
 * Operator's last resort for a record that will never settle by itself (for example, signed but never sent).
 * Refuses while the chain has a receipt for it or while it is too young, then marks it FAILED.
 */
export async function abandonWith(
  deps: ReconcileDeps,
  id: string,
  why: string,
  opts: { now?: number; couldStillMine?: boolean } = {},
): Promise<JournalRecord> {
  const now = opts.now ?? Date.now();
  assertChainId(await deps.getChainId());
  const rec = unresolved().find((r) => r.id === id);
  if (!rec) throw new Error(`${id} is not an open record`);
  if (!why.trim()) throw new Error("a reason is required");
  const ageMs = now - Date.parse(rec.createdAt);
  if (ageMs < SETTLE_AFTER_MS) throw new Error(`${id} is too recent to abandon; wait and reconcile first`);
  if (rec.hash && (await deps.getReceipt(rec.hash))) throw new Error(`${id} has a receipt on-chain; run reconcile instead`);
  // A signed transaction whose nonce is still free can be mined later, whatever the journal says. Abandoning
  // it frees the wallet to send again, so both could run. That needs an explicit acknowledgement.
  if (rec.nonce !== undefined && (await deps.getNonce(rec.from)) <= rec.nonce && !opts.couldStillMine) {
    throw new Error(
      `${id} is signed and its nonce ${rec.nonce} is still free, so it could still be mined. ` +
        "Try rebroadcast first. To abandon it anyway, add --could-still-mine.",
    );
  }
  const { record, applied } = tryUpdateRecord(id, { status: "FAILED", reason: `abandoned by operator: ${why}` }, [rec.status]);
  if (!applied) throw new Error(`${id} changed to ${record.status} meanwhile; nothing was abandoned`);
  log("warn", "record abandoned by operator", { id, hash: rec.hash, why, couldStillMine: opts.couldStillMine === true });
  return record;
}
