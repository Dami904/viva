// Arc clients and the deployed contract, for the network chosen in src/network.ts (testnet unless VIVA_NETWORK=mainnet).

import "dotenv/config";
import fs from "node:fs";
import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  erc20Abi,
  http,
  keccak256,
  TransactionReceiptNotFoundError,
  type Account,
  type Address,
  type Hex,
  type TransactionReceipt,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { abi } from "./abi.js";
import type { Domain } from "./core.js";
import type { JournalRecord } from "./journal.js";
import { checkPin, network } from "./network.js";
import { abandonWith, floorFees, rebroadcastWith, reconcileWith, runTx, SEND_ONCE_TRANSPORT, sweepRequest, type ReconcileDeps } from "./tx.js";

export { OpenRecordError } from "./journal.js";
export { DefinitiveFailure, UnknownOutcome } from "./tx.js";

export const NETWORK = network();
export const chain = NETWORK.chain;
export const RPC = NETWORK.rpc;
export const USDC = NETWORK.usdc as Address;
export const EXPLORER = NETWORK.explorer;
/** The .env variable holding the funded main wallet's key: a separate one on mainnet, so a testnet key never pays real USDC. */
export const MAIN_KEY_VAR = NETWORK.name === "mainnet" ? "MAINNET_PRIVATE_KEY" : "PRIVATE_KEY";
export const USDC_DECIMALS = 6;

export const publicClient = createPublicClient({ chain, transport: http(RPC) });

// viem retries a failed HTTP request three times by default. Reads may retry. The one call that hands a signed
// transaction to the network goes through this client, which never retries: an error there is recorded as
// UNKNOWN and settled by `reconcile`, not papered over by a second attempt.
const sendOnceClient = createPublicClient({ chain, transport: http(RPC, SEND_ONCE_TRANSPORT) });

export interface Deployment {
  chainId: number;
  address: Address;
  deployTx: Hex;
  deployBlock: number;
  /** keccak256 of the deployed runtime code. The verifier accepts only this. */
  codeHash: Hex;
}

const DEPLOYMENT_FILE = new URL(`./${NETWORK.pin}`, import.meta.url);

export function deployment(): Deployment {
  if (!fs.existsSync(DEPLOYMENT_FILE)) throw new Error(`no src/${NETWORK.pin}: run \`pnpm ${NETWORK.name === "mainnet" ? "deploy:mainnet" : "deploy:testnet"}\` first`);
  return checkPin(JSON.parse(fs.readFileSync(DEPLOYMENT_FILE, "utf8")) as Deployment, NETWORK.chainId, `src/${NETWORK.pin}`);
}

export function domain(): Domain {
  const d = deployment();
  return { chainId: d.chainId, contract: d.address };
}

/** An account from a private key held in an environment variable. The key is never printed. */
export function accountFromEnv(name: string): Account {
  const key = process.env[name];
  if (!key) throw new Error(`${name} is not set in .env`);
  return privateKeyToAccount(key as Hex);
}

export function walletFor(account: Account) {
  return createWalletClient({ account, chain, transport: http(RPC) });
}

/** Current fees, never under Arc's 20 gwei floor (below it a transaction is dropped without an error). */
export async function fees() {
  return floorFees(await publicClient.estimateFeesPerGas());
}

const RECEIPT_TIMEOUT_MS = Number(process.env.SEALED_RECEIPT_TIMEOUT_MS || 120_000);

/** Sign, journal, send and wait for one transaction. The rules live in `runTx` (src/tx.ts). */
export function sendTx(
  account: Account,
  action: string,
  /** gas and fees: fixed by the caller, so the fee can't exceed what it reserved (sweepUsdc). Otherwise estimated. */
  tx: { to?: Address; data: Hex; gas?: bigint; maxFeePerGas?: bigint; maxPriorityFeePerGas?: bigint },
  meta: Record<string, unknown> = {},
): Promise<TransactionReceipt> {
  const wallet = walletFor(account);
  return runTx<TransactionReceipt>(
    {
      getChainId: () => publicClient.getChainId(),
      sign: async () => {
        // Estimating gas runs the call, so a revert surfaces here with the contract's own error, before signing.
        // The caller's own gas and fees, if it gave any, win over the estimate.
        const request = await wallet.prepareTransactionRequest({ ...(await fees()), ...tx } as never);
        const serialized = await wallet.signTransaction(request as never);
        return { serialized, hash: keccak256(serialized), nonce: Number((request as { nonce: number }).nonce) };
      },
      sendRaw: async (serializedTransaction) => {
        await sendOnceClient.sendRawTransaction({ serializedTransaction });
      },
      waitForReceipt: (hash) => publicClient.waitForTransactionReceipt({ hash, timeout: RECEIPT_TIMEOUT_MS }),
    },
    { action, from: account.address, to: tx.to ?? null, meta },
  );
}

/** A contract this client talks to: SealedExam by default, or PrivateExam (src/private-round.ts). */
export interface ContractRef {
  address: Address;
  abi: readonly unknown[];
}
const sealedExam = (): ContractRef => ({ address: deployment().address, abi });

/** Call a contract function (SealedExam unless `target` says otherwise) and wait for it. */
export function send(
  account: Account,
  functionName: string,
  args: readonly unknown[],
  meta: Record<string, unknown> = {},
  target: ContractRef = sealedExam(),
): Promise<TransactionReceipt> {
  const data = encodeFunctionData({ abi: target.abi, functionName, args } as never);
  return explainRevert(account, functionName, args, target).then(() => sendTx(account, functionName, { to: target.address, data }, meta));
}

/**
 * Run the call first as a read (no gas, nothing journaled) with the contract's own ABI, so a revert is reported
 * by the contract's error name (say, WrongPhase) instead of "reverted for an unknown reason". Only a decoded
 * revert stops here; any other problem (an RPC hiccup) is left for the real send to report.
 */
async function explainRevert(account: Account, functionName: string, args: readonly unknown[], target: ContractRef): Promise<void> {
  try {
    await publicClient.simulateContract({ account, address: target.address, abi: target.abi, functionName, args } as never);
  } catch (err) {
    const reverted = err instanceof BaseError ? err.walk((e) => e instanceof ContractFunctionRevertedError) : null;
    if (reverted instanceof ContractFunctionRevertedError && reverted.data?.errorName) {
      throw new Error(`${functionName} was not sent: the contract refused it with ${reverted.data.errorName}()`, { cause: err });
    }
  }
}

/** The chain's own clock: the latest block's timestamp. */
export async function chainNow(): Promise<bigint> {
  return (await publicClient.getBlock()).timestamp;
}

export function read<T = unknown>(functionName: string, args: readonly unknown[] = [], target: ContractRef = sealedExam()): Promise<T> {
  return publicClient.readContract({ address: target.address, abi: target.abi, functionName, args } as never) as Promise<T>;
}

export function usdcBalance(who: Address): Promise<bigint> {
  return publicClient.readContract({ address: USDC, abi: erc20Abi, functionName: "balanceOf", args: [who] });
}

/** Make sure the contract may pull at least `amount` USDC from `account`. */
export async function ensureAllowance(account: Account, amount: bigint, spender: Address = deployment().address): Promise<void> {
  if (amount === 0n) return;
  const current = await publicClient.readContract({
    address: USDC,
    abi: erc20Abi,
    functionName: "allowance",
    args: [account.address, spender],
  });
  if (current >= amount) return;
  const data = encodeFunctionData({ abi: erc20Abi, functionName: "approve", args: [spender, amount] });
  await sendTx(account, "approve", { to: USDC, data }, { spender, amount: amount.toString() });
}

export async function transferUsdc(from: Account, to: Address, amount: bigint): Promise<Hex> {
  const data = encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to, amount] });
  const receipt = await sendTx(from, "transfer", { to: USDC, data }, { to, amount: amount.toString() });
  return receipt.transactionHash;
}

/**
 * Send everything `from` holds to `to`, less the fee for this transfer. Returns null, sending nothing, when the balance
 * doesn't cover the fee.
 */
export async function sweepUsdc(from: Account, to: Address): Promise<{ amount: bigint; tx: Hex } | null> {
  const req = sweepRequest(await usdcBalance(from.address), await fees());
  if (!req) return null;
  const { amount, ...limits } = req;
  const data = encodeFunctionData({ abi: erc20Abi, functionName: "transfer", args: [to, amount] });
  const receipt = await sendTx(from, "sweep", { to: USDC, data, ...limits }, { to, amount: amount.toString() });
  return { amount, tx: receipt.transactionHash };
}

/** Settle every open journal record against the chain. The rules live in `reconcileWith` (src/tx.ts). */
const reconcileDeps: ReconcileDeps = {
    getChainId: () => publicClient.getChainId(),
    getNonce: (from) => publicClient.getTransactionCount({ address: from as Address, blockTag: "latest" }),
    getReceipt: async (hash) => {
      try {
        const r = await publicClient.getTransactionReceipt({ hash: hash as Hex });
        return { status: r.status, blockNumber: Number(r.blockNumber), contractAddress: r.contractAddress };
      } catch (err) {
        if (err instanceof TransactionReceiptNotFoundError) return null;
        throw err; // an outage must not look like "no receipt"
      }
    },
};

export const reconcile = (): Promise<JournalRecord[]> => reconcileWith(reconcileDeps);

/** Re-send a stuck record's own signed bytes (same nonce, so it can execute at most once). */
export const rebroadcast = (id: string): Promise<JournalRecord> =>
  rebroadcastWith(
    {
      getChainId: () => publicClient.getChainId(),
      sendRaw: async (serializedTransaction) => {
        await sendOnceClient.sendRawTransaction({ serializedTransaction });
      },
    },
    id,
  );

/** Mark a record that can never settle as FAILED, after checking the chain has no receipt for it. */
export const abandon = (id: string, why: string, couldStillMine = false): Promise<JournalRecord> =>
  abandonWith(reconcileDeps, id, why, { couldStillMine });

/** A transaction's explorer link. null means the step was already on-chain, so nothing was sent this time. */
export const txUrl = (hash: Hex | null) => (hash ? `${EXPLORER}/tx/${hash}` : "(already on-chain; nothing sent)");
export const addressUrl = (a: Address) => `${EXPLORER}/address/${a}`;

/** An optional secret from .env, by name; undefined when unset. Never printed. */
export function optionalSecretFromEnv(name: "MAINNET_MORSE_PRIVATE_KEY"): string | undefined {
  return process.env[name] || undefined;
}

/** A non-wallet secret from .env (the only place secrets are read). Throws if it is missing. */
export function secretFromEnv(name: "GEMINI_API_KEY"): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set in .env`);
  return v;
}
