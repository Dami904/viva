// The deploy script's decisions, with the chain and the terminal faked: on mainnet nothing is sent until a person
// at a terminal confirms, and an earlier deployment is pinned only if the chain proves it is ours.

import assert from "node:assert/strict";
import { test } from "node:test";
import { checkDeployTx, deployWithConfirmation, type DeployFlowDeps } from "../src/deploy-plan.js";
import { networkFrom } from "../src/network.js";

const mainnet = networkFrom({ VIVA_NETWORK: "mainnet", VIVA_EPOCHS: "2" });
const testnet = networkFrom({});

function flow(over: Partial<DeployFlowDeps> = {}) {
  const calls: string[] = [];
  const said: string[] = [];
  const deps: DeployFlowDeps = {
    network: mainnet,
    deployer: "0xD0",
    isTTY: true,
    ask: async () => (calls.push("ask"), "mainnet"),
    say: (line) => said.push(line),
    token: async () => ({ address: "0x3600000000000000000000000000000000000000", symbol: "USDC", decimals: 6, balance: 5_000_000n }),
    send: async () => (calls.push("send"), "receipt"),
    ...over,
  };
  return { deps, calls, said };
}

test("mainnet: a confirmed deploy is sent once, after the person saw the chain, RPC, token and balance", async () => {
  const { deps, calls, said } = flow();
  assert.equal(await deployWithConfirmation(deps), "receipt");
  assert.deepEqual(calls, ["ask", "send"]);
  const shown = said.join("\n");
  for (const s of ["5042", "https://rpc.mainnet.arc.io", "0x3600000000000000000000000000000000000000", "USDC", "5", "0xD0"]) {
    assert.ok(shown.includes(s), `shows ${s}`);
  }
});

test("mainnet: any answer but \"mainnet\" sends nothing", async () => {
  for (const answer of ["", "yes", "Mainnet", "testnet"]) {
    const { deps, calls } = flow({ ask: async () => (answer) });
    await assert.rejects(deployWithConfirmation(deps), /not confirmed/);
    assert.ok(!calls.includes("send"), answer);
  }
});

test("mainnet: with no terminal (a script, CI, an agent) it neither asks nor sends", async () => {
  const { deps, calls } = flow({ isTTY: false });
  await assert.rejects(deployWithConfirmation(deps), /not confirmed/);
  assert.deepEqual(calls, []);
});

test("mainnet: a token that isn't USDC with 6 decimals stops the deploy before the question", async () => {
  const { deps, calls } = flow({ token: async () => ({ address: "0x36", symbol: "USDT", decimals: 6, balance: 1n }) });
  await assert.rejects(deployWithConfirmation(deps), /USDC/);
  assert.deepEqual(calls, []);
});

test("testnet: deploys without asking", async () => {
  const { deps, calls } = flow({ network: testnet });
  await deployWithConfirmation(deps);
  assert.deepEqual(calls, ["send"]);
});

const USDC_ARG = "0".repeat(24) + "3600000000000000000000000000000000000000";
const EXPECTED = "0x6080abcd" + USDC_ARG; // creation bytecode followed by the encoded USDC constructor argument
const good = {
  tx: { input: "0x6080ABCD" + USDC_ARG, to: null },
  receipt: { status: "success" as const, contractAddress: "0xC0DE" },
};

test("pinning an earlier deployment: accepted only when its transaction created this address from our bytecode and USDC", () => {
  assert.doesNotThrow(() => checkDeployTx(good.tx, good.receipt, EXPECTED, "0xc0de"));
  assert.throws(() => checkDeployTx(good.tx, good.receipt, EXPECTED, "0xbeef"), /address/);
  assert.throws(() => checkDeployTx({ ...good.tx, input: "0xdeadbeef" + USDC_ARG }, good.receipt, EXPECTED, "0xc0de"), /bytecode/);
  const otherToken = "0x6080abcd" + "0".repeat(24) + "1111111111111111111111111111111111111111";
  assert.throws(() => checkDeployTx({ ...good.tx, input: otherToken }, good.receipt, EXPECTED, "0xc0de"), /bytecode and USDC/, "a deployment bound to another token is never pinned");
  assert.throws(() => checkDeployTx({ ...good.tx, to: "0x1" }, good.receipt, EXPECTED, "0xc0de"), /create/);
  assert.throws(() => checkDeployTx(good.tx, { ...good.receipt, status: "reverted" }, EXPECTED, "0xc0de"), /revert/);
  assert.throws(() => checkDeployTx(null, good.receipt, EXPECTED, "0xc0de"), /not found/);
});
