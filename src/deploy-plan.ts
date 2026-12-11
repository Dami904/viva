// What the deploy script should do, decided from the journal and whether a pin exists.
// The contract is immutable and the pin is what the verifier trusts, so a second deployment must never happen
// by accident. Pure, so each branch is tested.

import fs from "node:fs";
import path from "node:path";
import { formatUnits } from "viem";
import { recordChainId, type JournalRecord } from "./journal.js";
import { checkUsdcToken, mainnetDeployConfirmed, type Network } from "./network.js";

export type DeployPlan =
  | { kind: "refuse-pinned" }
  | { kind: "refuse-open"; record: JournalRecord }
  | { kind: "refuse-incomplete"; record: JournalRecord }
  | { kind: "pin"; address: string; hash: string; blockNumber: number; record: JournalRecord }
  | { kind: "deploy" };

/** `action` is the journal action this contract's deployments are recorded under ("deploy" for SealedExam,
 *  "deploy-private" for PrivateExam), so one contract's deployment is never mistaken for another's. Only
 *  records of `chainId` count, so a testnet deployment is never pinned as a mainnet one. `retired` lists the
 *  addresses and deploy transactions of earlier versions whose pins were moved to src/retired/: their confirmed
 *  deployments are skipped,
 *  so a new version can be deployed, while the new version's own deployment is still pinned, never repeated. */
export function planDeploy(
  journal: JournalRecord[],
  pinExists: boolean,
  action = "deploy",
  chainId = 5042002,
  retired: readonly string[] = [],
): DeployPlan {
  if (pinExists) return { kind: "refuse-pinned" };
  const gone = new Set(retired.map((a) => a.toLowerCase()));
  // Matched by contract address, or by deploy transaction for older records that never stored an address.
  const isRetired = (r: JournalRecord) =>
    r.status === "CONFIRMED" &&
    ((!!r.contractAddress && gone.has(r.contractAddress.toLowerCase())) || (!!r.hash && gone.has(r.hash.toLowerCase())));
  const earlier = journal.filter((r) => r.action === action && r.status !== "FAILED" && recordChainId(r) === chainId && !isRetired(r));
  const open = earlier.find((r) => r.status !== "CONFIRMED");
  if (open) return { kind: "refuse-open", record: open };
  const done = earlier.at(-1);
  if (!done) return { kind: "deploy" };
  if (!done.contractAddress || !done.hash || done.blockNumber === undefined) return { kind: "refuse-incomplete", record: done };
  return { kind: "pin", address: done.contractAddress, hash: done.hash, blockNumber: done.blockNumber, record: done };
}

/** The addresses of `chainId`'s retired pins, from the .json files in src/retired/. A file that doesn't parse or
 *  lacks a numeric chainId or a string address throws, naming the file: a broken file never passes silently. */
export function retiredFrom(files: readonly { name: string; text: string }[], chainId: number): string[] {
  const out: string[] = [];
  for (const f of files) {
    if (!f.name.endsWith(".json")) continue;
    let p: { chainId?: unknown; address?: unknown; deployTx?: unknown };
    try {
      p = JSON.parse(f.text);
    } catch (e) {
      throw new Error(`src/retired/${f.name} is not valid JSON: ${(e as Error).message}`, { cause: e });
    }
    if (typeof p.chainId !== "number") throw new Error(`src/retired/${f.name} has no numeric chainId`);
    if (typeof p.address !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(p.address)) throw new Error(`src/retired/${f.name} has no 20-byte address`);
    if (p.deployTx !== undefined && (typeof p.deployTx !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(p.deployTx))) {
      throw new Error(`src/retired/${f.name} has a malformed deployTx`);
    }
    if (p.chainId === chainId) out.push(p.address, ...(typeof p.deployTx === "string" ? [p.deployTx] : []));
  }
  return out;
}

export interface RetiredPin {
  address: `0x${string}`;
  deployBlock: number;
  codeHash: `0x${string}`;
}

/** The complete retired pins of one contract (files whose name starts with `prefix`, such as "deployment." or
 *  "private-deployment.") for `chainId`, for the verifier. Anything incomplete throws, naming the file. */
export function retiredPinsFrom(files: readonly { name: string; text: string }[], chainId: number, prefix: string): RetiredPin[] {
  const mine = files.filter((f) => f.name.startsWith(prefix) && f.name.endsWith(".json"));
  retiredFrom(mine, chainId); // the shared checks: valid JSON, a numeric chainId and an address
  const out: RetiredPin[] = [];
  for (const f of mine) {
    const p = JSON.parse(f.text) as { chainId: number; address: string; deployBlock?: unknown; codeHash?: unknown };
    if (p.chainId !== chainId) continue;
    if (!Number.isInteger(p.deployBlock) || (p.deployBlock as number) < 0) throw new Error(`src/retired/${f.name} has no whole-number deployBlock`);
    if (typeof p.codeHash !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(p.codeHash)) throw new Error(`src/retired/${f.name} has no 32-byte codeHash`);
    out.push({ address: p.address as `0x${string}`, deployBlock: p.deployBlock as number, codeHash: p.codeHash as `0x${string}` });
  }
  return out;
}

/** SealedExam's retired pins for `chainId`, read from `dir` (src/retired/), for the verifier. A missing folder is
 *  none; a broken file throws, naming it. PrivateExam's files are never included. */
export function readRetiredPins(dir: string, chainId: number): RetiredPin[] {
  if (!fs.existsSync(dir)) return [];
  const files = fs.readdirSync(dir).map((name) => ({ name, text: fs.readFileSync(path.join(dir, name), "utf8") }));
  return retiredPinsFrom(files, chainId, "deployment.");
}

export interface DeployFlowDeps<R = unknown> {
  network: Network;
  deployer: string;
  isTTY: boolean;
  ask(question: string): Promise<string>;
  say(line: string): void;
  /** The token at the network's USDC address, and the deployer's balance of it. */
  token(): Promise<{ address: string; symbol: string; decimals: number; balance: bigint }>;
  /** Sends the deployment. Called at most once, and on mainnet only after confirmation. */
  send(): Promise<R>;
}

/**
 * Send a deployment. On mainnet, first show the chain, RPC, token and balance, check the token is USDC, and go
 * ahead only if a person at a terminal types "mainnet". Throws, having sent nothing, otherwise.
 */
export async function deployWithConfirmation<R>(d: DeployFlowDeps<R>): Promise<R> {
  if (d.network.name !== "mainnet") return d.send();
  const t = await d.token();
  checkUsdcToken(t.symbol, t.decimals);
  d.say(`network   Arc mainnet, chain ${d.network.chainId}, RPC ${d.network.rpc}`);
  d.say(`token     ${t.symbol} at ${t.address} (bound to the contract for good)`);
  d.say(`deployer  ${d.deployer}, holding ${formatUnits(t.balance, t.decimals)} ${t.symbol}. Gas is paid in real USDC.`);
  const answer = d.isTTY ? await d.ask('Type "mainnet" to deploy: ') : "";
  if (!mainnetDeployConfirmed(d.isTTY, answer)) {
    throw new Error('not confirmed: a mainnet deploy needs a person at a terminal typing "mainnet". Nothing was sent.');
  }
  return d.send();
}

/**
 * Before pinning an earlier deployment from the journal, the chain must show that its transaction is a contract
 * creation that succeeded, made this address, and sent exactly `expectedInput`: this contract's bytecode with this
 * network's USDC as the constructor argument. (The runtime code can't be compared directly: the USDC address is an
 * immutable baked into it.)
 */
export function checkDeployTx(
  tx: { input: string; to: string | null } | null,
  receipt: { status: "success" | "reverted"; contractAddress?: string | null } | null,
  expectedInput: string,
  address: string,
): void {
  if (!tx || !receipt) throw new Error("the deployment transaction was not found on this chain");
  if (tx.to !== null) throw new Error("that transaction did not create a contract");
  if (receipt.status !== "success") throw new Error("that deployment transaction reverted");
  if (tx.input.toLowerCase() !== expectedInput.toLowerCase()) {
    throw new Error("that transaction did not deploy this contract's bytecode and USDC address");
  }
  if ((receipt.contractAddress ?? "").toLowerCase() !== address.toLowerCase()) {
    throw new Error(`that transaction created ${receipt.contractAddress}, not the address ${address} in the journal`);
  }
}
