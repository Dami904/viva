// The network switch: testnet unless mainnet is asked for by name, and nothing of one network used on the other.

import assert from "node:assert/strict";
import path from "node:path";
import { test } from "node:test";
import { checkPin, checkUsdcToken, mainnetDeployConfirmed, network, networkFrom } from "../src/network.js";

test("no setting means testnet, with testnet's chain, RPC, explorer, Walrus and files", () => {
  const n = networkFrom({});
  assert.equal(n.name, "testnet");
  assert.equal(n.chainId, 5042002);
  assert.equal(n.chain.id, 5042002);
  assert.equal(n.rpc, "https://rpc.testnet.arc.io");
  assert.equal(n.explorer, "https://explorer.testnet.arc.io");
  assert.equal(n.walrus, "testnet");
  assert.equal(n.aggregator, "https://aggregator.walrus-testnet.walrus.space");
  assert.equal(n.pin, "deployment.json");
  assert.equal(n.privatePin, "private-deployment.json");
  assert.equal(n.home("/repo"), path.join("/repo", "private"));
  assert.equal(n.epochs, "10");
});

test("mainnet only by its exact name, with every piece switched over", () => {
  const n = networkFrom({ VIVA_NETWORK: "mainnet", VIVA_EPOCHS: "3" });
  assert.equal(n.name, "mainnet");
  assert.equal(n.chainId, 5042);
  assert.equal(n.chain.id, 5042);
  assert.equal(n.rpc, "https://rpc.mainnet.arc.io");
  assert.equal(n.explorer, "https://explorer.arc.io");
  assert.equal(n.walrus, "mainnet");
  assert.equal(n.aggregator, "https://aggregator.walrus-mainnet.walrus.space");
  assert.equal(n.pin, "deployment.mainnet.json");
  assert.equal(n.privatePin, "private-deployment.mainnet.json");
  assert.equal(n.home("/repo"), path.join("/repo", "private", "mainnet"), "journal, wallets and committee keys kept apart");
  assert.equal(n.epochs, "3");
});

test("an unknown network name is refused, not treated as testnet or mainnet", () => {
  for (const v of ["Mainnet", "main", "arc", "5042", " mainnet"]) {
    assert.throws(() => networkFrom({ VIVA_NETWORK: v }), /VIVA_NETWORK/);
  }
  assert.equal(networkFrom({ VIVA_NETWORK: "testnet" }).name, "testnet");
  assert.equal(networkFrom({ VIVA_NETWORK: "" }).name, "testnet");
});

test("mainnet needs VIVA_EPOCHS set: storage lifetime and cost there are a choice, not a default", () => {
  assert.throws(() => networkFrom({ VIVA_NETWORK: "mainnet" }), /VIVA_EPOCHS/);
  assert.throws(() => networkFrom({ VIVA_NETWORK: "mainnet", VIVA_EPOCHS: "0" }), /VIVA_EPOCHS/);
  assert.throws(() => networkFrom({ VIVA_NETWORK: "mainnet", VIVA_EPOCHS: "two" }), /VIVA_EPOCHS/);
});

test("on mainnet, testnet's ARC_RPC and WALRUS_AGGREGATOR are ignored; its own overrides can't point at testnet", () => {
  const m = { VIVA_NETWORK: "mainnet", VIVA_EPOCHS: "2" };
  const n = networkFrom({ ...m, ARC_RPC: "https://rpc.testnet.arc.io", WALRUS_AGGREGATOR: "https://aggregator.walrus-testnet.walrus.space" });
  assert.equal(n.rpc, "https://rpc.mainnet.arc.io");
  assert.equal(n.aggregator, "https://aggregator.walrus-mainnet.walrus.space");
  assert.throws(() => networkFrom({ ...m, MAINNET_ARC_RPC: "https://rpc.testnet.arc.io" }), /testnet/);
  assert.throws(() => networkFrom({ ...m, MAINNET_WALRUS_AGGREGATOR: "https://aggregator.walrus-testnet.walrus.space" }), /testnet/);
  assert.equal(networkFrom({ ...m, MAINNET_ARC_RPC: "https://my-node.example/arc" }).rpc, "https://my-node.example/arc");
  assert.equal(networkFrom({ MAINNET_ARC_RPC: "https://my-node.example/arc" }).rpc, "https://rpc.testnet.arc.io", "testnet ignores mainnet's override");
});

test("a mainnet deploy needs a person at a terminal who types mainnet", () => {
  assert.equal(mainnetDeployConfirmed(true, "mainnet"), true);
  assert.equal(mainnetDeployConfirmed(true, " mainnet \n"), true);
  assert.equal(mainnetDeployConfirmed(true, "yes"), false);
  assert.equal(mainnetDeployConfirmed(true, ""), false);
  assert.equal(mainnetDeployConfirmed(false, "mainnet"), false, "piped input (a script, CI, an agent) never confirms");
});

test("USDC comes from the network: testnet's USDC override is ignored on mainnet", () => {
  const usdc = "0x3600000000000000000000000000000000000000";
  assert.equal(networkFrom({}).usdc, usdc);
  assert.equal(networkFrom({ USDC: "0x1111111111111111111111111111111111111111" }).usdc, "0x1111111111111111111111111111111111111111");
  const m = { VIVA_NETWORK: "mainnet", VIVA_EPOCHS: "2" };
  assert.equal(networkFrom({ ...m, USDC: "0x1111111111111111111111111111111111111111" }).usdc, usdc);
  assert.equal(networkFrom({ ...m, MAINNET_USDC: "0x2222222222222222222222222222222222222222" }).usdc, "0x2222222222222222222222222222222222222222");
  assert.throws(() => networkFrom({ ...m, MAINNET_USDC: "nope" }), /MAINNET_USDC/);
});

test("a deploy binds the contract to USDC for good, so the token must say it is USDC with 6 decimals", () => {
  assert.doesNotThrow(() => checkUsdcToken("USDC", 6));
  assert.throws(() => checkUsdcToken("USDT", 6), /USDC/);
  assert.throws(() => checkUsdcToken("USDC", 18), /6 decimals/);
});

test("a contract pin for another chain is refused, so a copied testnet pin can't be used on mainnet", () => {
  const pin = { chainId: 5042002, address: "0xabc" };
  assert.equal(checkPin(pin, 5042002, "src/deployment.json"), pin);
  assert.throws(() => checkPin(pin, 5042, "src/deployment.mainnet.json"), /5042002.*5042|deployment\.mainnet/);
  assert.throws(() => checkPin({ address: "0xabc" } as never, 5042, "x"), /chain/);
});

test("network() follows the environment each time it is read (no stale value from before .env loaded)", () => {
  const saved = { n: process.env.VIVA_NETWORK, e: process.env.VIVA_EPOCHS };
  try {
    delete process.env.VIVA_NETWORK;
    assert.equal(network().name, "testnet");
    process.env.VIVA_NETWORK = "mainnet";
    process.env.VIVA_EPOCHS = "2";
    assert.equal(network().name, "mainnet");
  } finally {
    if (saved.n === undefined) delete process.env.VIVA_NETWORK; else process.env.VIVA_NETWORK = saved.n;
    if (saved.e === undefined) delete process.env.VIVA_EPOCHS; else process.env.VIVA_EPOCHS = saved.e;
  }
});
