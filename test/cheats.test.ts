// Every "try to cheat" button on the web page must be caught, with the finding it names, on every real testnet round.
// Offline: each bundle's own record stands in for Arc and Walrus.

import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import type { Hex } from "viem";
import { chainPart, type Bundle } from "../src/bundle.js";
import { CHEATS } from "../src/cheats.js";
import current from "../src/deployment.json" with { type: "json" };
// Testnet rounds 1 and 2 ran on v1 of the testnet contract, now retired; testnet-v2-round-N ran on the current one.
import deployment from "../src/retired/deployment.testnet.v1.json" with { type: "json" };
import { verify, type VerifyDeps } from "../src/verify.js";

const PIN = deployment.codeHash as Hex;
function honestAt(pin: Hex) {
  return (original: Bundle): VerifyDeps => ({
    pinnedCodeHash: pin,
    readChain: async () => structuredClone(chainPart(original)),
    codeHash: async () => pin,
    fetchBlob: async (id) => (Object.hasOwn(original.blobs, id) ? { kind: "ok", bytes: new Uint8Array(Buffer.from(original.blobs[id]!, "base64")) } : { kind: "missing" }),
  });
}
const honest = honestAt(PIN);

// As the page and CLI run now: v2 is pinned and these rounds' v1 deployment is retired, so every check goes through
// the retired path. Every cheat must still be caught there.
const V2 = `0x${"2".repeat(64)}` as Hex;
function asDeployed(original: Bundle): VerifyDeps {
  return { ...honest(original), pinnedCodeHash: V2, retired: [{ address: original.contract, codeHash: PIN }] };
}

const RUNS: [string, string, (b: Bundle) => VerifyDeps][] = [
  ...["examples/round-1.bundle.json", "examples/round-2.bundle.json"].flatMap((f) => [
    [f, "v1 pinned", honest] as [string, string, (b: Bundle) => VerifyDeps],
    [f, "v1 retired, v2 pinned", asDeployed] as [string, string, (b: Bundle) => VerifyDeps],
  ]),
  ["examples/testnet-v2-round-2.bundle.json", "current contract pinned", honestAt(current.codeHash as Hex)],
];

test("the current-contract example really is on the pinned testnet contract", () => {
  const b = JSON.parse(fs.readFileSync("examples/testnet-v2-round-2.bundle.json", "utf8")) as Bundle;
  assert.equal(b.contract.toLowerCase(), current.address.toLowerCase());
  assert.equal(b.chainId, current.chainId);
});

for (const [file, setup, deps] of RUNS) {
  const original = JSON.parse(fs.readFileSync(file, "utf8")) as Bundle;

  test(`${file} (${setup}): untouched, it is VERIFIED`, async () => {
    assert.equal((await verify(structuredClone(original), deps(original))).verdict, "VERIFIED");
  });

  for (const c of CHEATS) {
    test(`${file} (${setup}): "${c.label}" is REFUSED with ${c.expect}`, async () => {
      const b = structuredClone(original);
      const said = c.apply(b);
      assert.notEqual(JSON.stringify(b), JSON.stringify(original), "the cheat changed nothing");
      assert.ok(said.length > 0);
      const r = await verify(b, deps(original));
      assert.equal(r.verdict, "REFUSED");
      assert.ok(r.findings.some((f) => f.code === c.expect), JSON.stringify(r.findings));
    });
  }
}

test("memo: a success is reused, a failure is forgotten so the next check asks again", async () => {
  const { memo } = await import("../src/chain-reader.js");
  const cache = new Map<string, Promise<unknown>>();
  let calls = 0;
  const ok = () => memo(cache, "a", async () => ++calls);
  assert.equal(await ok(), 1);
  assert.equal(await ok(), 1);
  let fails = 0;
  const flaky = () => memo(cache, "b", async () => {
    if (++fails === 1) throw new Error("down");
    return "up";
  });
  await assert.rejects(flaky(), /down/);
  assert.equal(await flaky(), "up");
  assert.equal(fails, 2);
  assert.equal(await memo(undefined, "a", async () => "uncached"), "uncached");
});
