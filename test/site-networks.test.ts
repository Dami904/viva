// The live site checks each bundle against the network its chainId names, with that network's own pins and cache.

import assert from "node:assert/strict";
import { test } from "node:test";
import mainnetPin from "../src/deployment.mainnet.json" with { type: "json" };
import testnetPin from "../src/deployment.json" with { type: "json" };
import { makeLive, roundLabel, SITE_NETS, siteNetFor } from "../web/networks.js";

test("a mainnet bundle is checked against Arc mainnet, Walrus mainnet and the mainnet pin", () => {
  const n = siteNetFor(5042);
  assert.equal(n.name, "mainnet");
  assert.equal(n.chain.id, 5042);
  assert.equal(n.pin.address, mainnetPin.address);
  assert.match(n.rpc, /mainnet/);
  assert.match(n.aggregator, /walrus-mainnet/);
  assert.equal(n.explorer, "https://explorer.arc.io");
  assert.ok(n.retired.every((p) => p.chainId === 5042), "mainnet trusts only mainnet's retired builds");
});

test("anything else is checked against testnet (a bundle whose chainId differs from the chain read is refused: test/retired.test.ts)", () => {
  for (const id of [5042002, 1, "5042", undefined, null]) {
    const n = siteNetFor(id);
    assert.equal(n.name, "testnet", `chainId ${String(id)}`);
    assert.equal(n.pin.address, testnetPin.address);
    assert.ok(n.retired.every((p) => p.chainId === 5042002));
  }
});

test("each network's pin is for that network's chain, and the two never share an RPC or aggregator", () => {
  for (const n of Object.values(SITE_NETS)) assert.equal(n.pin.chainId, n.chain.id, n.name);
  assert.notEqual(SITE_NETS.mainnet.rpc, SITE_NETS.testnet.rpc);
  assert.notEqual(SITE_NETS.mainnet.aggregator, SITE_NETS.testnet.aggregator);
});

test("each network gets its own client and cache: the same blob ID exists on both, so a shared cache could serve testnet bytes for mainnet", () => {
  const made: number[] = [];
  const on = makeLive((n) => (made.push(n.chain.id), { id: n.chain.id }) as never);
  const t = on(SITE_NETS.testnet);
  const m = on(SITE_NETS.mainnet);
  assert.notEqual(t.cache, m.cache);
  assert.notEqual(t.client, m.client);
  assert.equal(on(SITE_NETS.testnet), t, "one per network, reused");
  assert.deepEqual(made, [5042002, 5042]);
});

test("round labels name the network, and a retired contract's version, so equal round numbers never look alike", () => {
  const retiredTestnet = SITE_NETS.testnet.retired[0]!.address;
  assert.equal(roundLabel({ chainId: 5042002, contract: retiredTestnet, roundId: 2 }), "Testnet v1 round 2");
  assert.equal(roundLabel({ chainId: 5042002, contract: SITE_NETS.testnet.pin.address.toUpperCase(), roundId: 2 }), "Testnet round 2");
  assert.equal(roundLabel({ chainId: 5042, contract: SITE_NETS.mainnet.pin.address, roundId: 1 }), "Mainnet round 1");
  assert.equal(roundLabel({ chainId: 5042, contract: SITE_NETS.mainnet.retired[0]!.address, roundId: 1 }), "Mainnet v1 round 1");
});
