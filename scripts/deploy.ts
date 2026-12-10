// Deploy SealedExam (or, with `private`, PrivateExam) to Arc testnet and pin it.
// Usage: pnpm deploy:testnet            SealedExam  -> src/deployment.json
//        pnpm deploy:private-testnet    PrivateExam -> src/private-deployment.json
//
// This script never deploys twice by accident. `planDeploy` (src/deploy-plan.ts) decides: refuse when a pin
// exists, refuse while an earlier deployment is undecided, and when an earlier deployment confirmed but the
// pin was never written, write the pin from the journal instead of deploying again.

import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { encodeDeployData, keccak256, type Address, type Hex } from "viem";
import { accountFromEnv, addressUrl, chain, publicClient, sendTx, txUrl, USDC } from "../src/chain.js";
import { planDeploy } from "../src/deploy-plan.js";
import { readJournal } from "../src/journal.js";
import { errorInfo, log } from "../src/log.js";
import { assertChainId } from "../src/tx.js";

// Resolved from this file, like the reader in src/chain.ts, so both agree wherever the command is run from.
const PRIVATE = process.argv.includes("private");
const CONTRACT = PRIVATE ? "PrivateExam" : "SealedExam";
const ACTION = PRIVATE ? "deploy-private" : "deploy"; // separate journal records: one never stands in for the other
const PIN = fileURLToPath(new URL(PRIVATE ? "../src/private-deployment.json" : "../src/deployment.json", import.meta.url));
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

try {
  const plan = planDeploy(readJournal(), fs.existsSync(PIN), ACTION);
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
    case "pin":
      assertChainId(await publicClient.getChainId());
      console.log("an earlier deployment confirmed; pinning it instead of deploying again");
      await writePin(plan.address as Address, plan.hash as Hex, plan.blockNumber);
      break;
    case "deploy": {
      assertChainId(await publicClient.getChainId());
      const artifact = JSON.parse(fs.readFileSync(ARTIFACT, "utf8"));
      const account = accountFromEnv("PRIVATE_KEY");
      console.log(`deploying ${CONTRACT}; deployer ${account.address}`);
      const receipt = await sendTx(account, ACTION, {
        data: encodeDeployData({ abi: artifact.abi, bytecode: artifact.bytecode.object as Hex, args: [USDC] }),
      });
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
