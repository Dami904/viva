// Deploy SealedExam (or, with `private`, PrivateExam) to Arc and pin it. The network comes from src/network.ts.
// Usage: pnpm deploy:testnet            SealedExam  -> src/deployment.json
//        pnpm deploy:private-testnet    PrivateExam -> src/private-deployment.json
//        pnpm deploy:mainnet            SealedExam  -> src/deployment.mainnet.json          (a person types "mainnet")
//        pnpm deploy:private-mainnet    PrivateExam -> src/private-deployment.mainnet.json  (a person types "mainnet")
//
// This script never deploys twice by accident. `planDeploy` (src/deploy-plan.ts) decides: refuse when a pin
// exists, refuse while an earlier deployment is undecided, and when an earlier deployment confirmed but the
// pin was never written, write the pin from the journal instead of deploying again.

import fs from "node:fs";
import readline from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { encodeDeployData, erc20Abi, keccak256, type Address, type Hex } from "viem";
import { accountFromEnv, addressUrl, chain, MAIN_KEY_VAR, NETWORK, publicClient, sendTx, txUrl, USDC } from "../src/chain.js";
import { checkDeployTx, deployWithConfirmation, planDeploy } from "../src/deploy-plan.js";
import { readJournal } from "../src/journal.js";
import { errorInfo, log } from "../src/log.js";
import { assertChainId } from "../src/tx.js";

// Resolved from this file, like the reader in src/chain.ts, so both agree wherever the command is run from.
const PRIVATE = process.argv.includes("private");
const CONTRACT = PRIVATE ? "PrivateExam" : "SealedExam";
const ACTION = PRIVATE ? "deploy-private" : "deploy"; // separate journal records: one never stands in for the other
const PIN = fileURLToPath(new URL(`../src/${PRIVATE ? NETWORK.privatePin : NETWORK.pin}`, import.meta.url));
const ARTIFACT = fileURLToPath(new URL(`../contracts/out/${CONTRACT}.sol/${CONTRACT}.json`, import.meta.url));

async function writePin(address: Address, deployTx: Hex, deployBlock: number): Promise<void> {
  const code = await publicClient.getCode({ address });
  if (!code) throw new Error(`no code at ${address}; the pin was not written`);
  const out = { chainId: chain.id, address, deployTx, deployBlock, codeHash: keccak256(code) };
  fs.writeFileSync(PIN, JSON.stringify(out, null, 2) + "\n");
  console.log(`deployed ${addressUrl(address)}`);
  console.log(`tx ${txUrl(deployTx)}`);
  console.log(`code hash ${out.codeHash}`);
}

function refuse(message: string, meta: Record<string, unknown>): never {
  log("error", "deployment refused", meta);
  console.error(message);
  process.exit(1);
}

// Pins of earlier versions, moved to src/retired/ by hand when a new version replaces them. Their deployments are
// skipped by planDeploy; only pins for this chain count.
function retiredAddresses(): string[] {
  const dir = fileURLToPath(new URL("../src/retired/", import.meta.url));
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(fs.readFileSync(`${dir}${f}`, "utf8")) as { chainId?: number; address?: string })
    .filter((p) => p.chainId === NETWORK.chainId && typeof p.address === "string")
    .map((p) => p.address as string);
}

try {
  const plan = planDeploy(readJournal(), fs.existsSync(PIN), ACTION, NETWORK.chainId, retiredAddresses());
  switch (plan.kind) {
    case "refuse-pinned":
      refuse(`${PIN} already exists. This contract is immutable; to deploy a new one, remove that file first.`, { why: plan.kind });
      break;
    case "refuse-open":
      refuse(`an earlier deployment (${plan.record.id}, ${plan.record.status}) is undecided. Run \`pnpm viva reconcile\`, then run this again.`, { why: plan.kind, id: plan.record.id, hash: plan.record.hash });
      break;
    case "refuse-incomplete":
      refuse(`journal record ${plan.record.id} is CONFIRMED but has no contract address. Look up ${plan.record.hash} on the explorer and write the pin by hand.`, { why: plan.kind, id: plan.record.id, hash: plan.record.hash });
      break;
    case "pin": {
      assertChainId(await publicClient.getChainId());
      console.log(`an earlier ${CONTRACT} deployment on Arc ${NETWORK.name} confirmed; checking it on-chain before pinning it`);
      const artifact = JSON.parse(fs.readFileSync(ARTIFACT, "utf8"));
      const hash = plan.hash as Hex;
      const [tx, receipt] = await Promise.all([
        publicClient.getTransaction({ hash }).catch(() => null),
        publicClient.getTransactionReceipt({ hash }).catch(() => null),
      ]);
      const expected = encodeDeployData({ abi: artifact.abi, bytecode: artifact.bytecode.object as Hex, args: [USDC] });
      checkDeployTx(tx && { input: tx.input, to: tx.to ?? null }, receipt, expected, plan.address);
      await writePin(plan.address as Address, hash, plan.blockNumber);
      break;
    }
    case "deploy": {
      assertChainId(await publicClient.getChainId());
      const artifact = JSON.parse(fs.readFileSync(ARTIFACT, "utf8"));
      const account = accountFromEnv(MAIN_KEY_VAR);
      console.log(`deploying ${CONTRACT} to Arc ${NETWORK.name} (chain ${chain.id}); deployer ${account.address}`);
      const rl = process.stdin.isTTY ? readline.createInterface({ input: process.stdin, output: process.stdout }) : null;
      let receipt;
      try {
        receipt = await deployWithConfirmation({
          network: NETWORK,
          deployer: account.address,
          isTTY: Boolean(process.stdin.isTTY),
          ask: (q) => (rl ? rl.question(q) : Promise.resolve("")),
          say: (line) => console.log(line),
          token: async () => {
            const [symbol, decimals, balance] = await Promise.all([
              publicClient.readContract({ address: USDC, abi: erc20Abi, functionName: "symbol" }),
              publicClient.readContract({ address: USDC, abi: erc20Abi, functionName: "decimals" }),
              publicClient.readContract({ address: USDC, abi: erc20Abi, functionName: "balanceOf", args: [account.address] }),
            ]);
            return { address: USDC, symbol, decimals, balance };
          },
          send: () =>
            sendTx(account, ACTION, {
              data: encodeDeployData({ abi: artifact.abi, bytecode: artifact.bytecode.object as Hex, args: [USDC] }),
            }),
        });
      } finally {
        rl?.close();
      }
      if (!receipt.contractAddress) throw new Error("deployment produced no contract address");
      await writePin(receipt.contractAddress, receipt.transactionHash, Number(receipt.blockNumber));
      console.log(`gas used ${receipt.gasUsed}`);
    }
  }
} catch (err) {
  log("error", "deployment failed", errorInfo(err));
  console.error(`deployment failed: ${errorInfo(err).errorMessage}`);
  process.exit(1);
}
