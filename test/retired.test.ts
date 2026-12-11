// Retired contract versions: rounds that ran on an earlier deployment keep verifying, each against that
// deployment's own pinned build and only at its own address. Offline: stub clients stand in for Arc.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { keccak256, type Address, type Hex, type PublicClient } from "viem";
import { chainPart, type Bundle } from "../src/bundle.js";
import { startBlock, verifyDepsWith, type Pin } from "../src/chain-reader.js";
import { readRetiredPins } from "../src/deploy-plan.js";
import { EXIT, runVerify } from "../src/verify-cli.js";
import { verify } from "../src/verify.js";

const original = JSON.parse(fs.readFileSync("examples/round-1.bundle.json", "utf8")) as Bundle;
const CODE = "0x6080604052" as Hex; // stands in for the v1 runtime code at the round's contract
const v1: Pin = { address: original.contract as Address, deployBlock: 123, codeHash: keccak256(CODE) };
const v2: Pin = { address: "0x00000000000000000000000000000000000000b2", deployBlock: 999, codeHash: `0x${"2".repeat(64)}` };
const served = async (id: string) => ({ kind: "ok" as const, bytes: new Uint8Array(Buffer.from(original.blobs[id]!, "base64")) });
const stubClient = (over: Record<string, unknown> = {}) => ({ chain: { id: original.chainId }, getCode: async () => CODE, ...over }) as unknown as PublicClient;

test("startBlock: a known deployment (current or retired) starts at its deploy block, case-insensitively", () => {
  const upper = original.contract.toUpperCase().replace("0X", "0x") as Address;
  assert.equal(startBlock([v2, v1], upper, 5), 123n);
  assert.equal(startBlock([v2, v1], v2.address, 5), 999n);
  assert.equal(startBlock([v2, v1], "0x00000000000000000000000000000000000000cc", 5), 5n, "an unknown contract uses the bundle's word");
});

test("verifyWith's wiring passes the retired pins: the v1 round verifies, and without them it can't be certified", async () => {
  const withRetired = { ...verifyDepsWith(stubClient(), v2, served, undefined, [v1]), readChain: async () => chainPart(original) };
  const r = await verify(original, withRetired);
  assert.equal(r.verdict, "VERIFIED", JSON.stringify(r.findings));
  assert.ok(r.warnings.some((w) => w.includes("retired deployment")));
  const without = { ...verifyDepsWith(stubClient(), v2, served, undefined, []), readChain: async () => chainPart(original) };
  const r2 = await verify(original, without);
  assert.equal(r2.verdict, "CAN'T CERTIFY");
  assert.deepEqual(r2.findings.map((f) => f.code), ["contract_unpinned"]);
});

test("verifyWith reads a retired round's logs from that deployment's own block", async () => {
  const seen: bigint[] = [];
  const client = stubClient({
    getBlockNumber: async () => 10n ** 12n,
    getLogs: async ({ fromBlock }: { fromBlock: bigint }) => {
      seen.push(fromBlock);
      throw new Error("stop after the first read");
    },
  });
  await assert.rejects(verifyDepsWith(client, v2, served, undefined, [v1]).readChain(original));
  assert.equal(seen[0], 123n);
});

test("a retired address on a bundle that claims another chain is refused", async () => {
  const otherChain = { ...chainPart(original), chainId: 5042 };
  const d = { ...verifyDepsWith(stubClient(), v2, served, undefined, [v1]), readChain: async () => otherChain };
  const r = await verify(original, d);
  assert.equal(r.verdict, "REFUSED");
  assert.ok(r.findings.some((f) => f.code === "record_mismatch"), JSON.stringify(r.findings));
});

test("the CLI's retired pins: SealedExam's only, this chain's only, and a broken file stops the check", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "viva-retired-"));
  const pin = (o: object) => JSON.stringify({ chainId: 5042002, address: `0x${"a".repeat(40)}`, deployBlock: 1, codeHash: `0x${"b".repeat(64)}`, ...o });
  fs.writeFileSync(path.join(dir, "deployment.testnet.v1.json"), pin({}));
  fs.writeFileSync(path.join(dir, "private-deployment.testnet.v1.json"), pin({ address: `0x${"c".repeat(40)}` }));
  fs.writeFileSync(path.join(dir, "deployment.mainnet.v1.json"), pin({ chainId: 5042, address: `0x${"d".repeat(40)}` }));
  assert.deepEqual(readRetiredPins(dir, 5042002).map((p) => p.address), [`0x${"a".repeat(40)}`]);
  assert.deepEqual(readRetiredPins(dir, 5042).map((p) => p.address), [`0x${"d".repeat(40)}`]);
  assert.deepEqual(readRetiredPins(path.join(dir, "absent"), 5042002), []);
  fs.writeFileSync(path.join(dir, "deployment.broken.json"), "{");
  assert.throws(() => readRetiredPins(dir, 5042002), /deployment\.broken\.json/);
});

test("the repo's own retired pins load for both networks", () => {
  assert.deepEqual(readRetiredPins("src/retired", 5042002).map((p) => p.address), ["0x53ba2e55b62f5f2a17eb0c329b745b9ea01f12e3"]);
  assert.deepEqual(readRetiredPins("src/retired", 5042).map((p) => p.address), ["0xfb6dd37fb42e6d2ad42f70bb6978e916c45cd1b4"]);
});

test("viva verify: a broken retired file means the check could not run (exit 3), never a verdict", async () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "viva-cli-")), "b.json");
  fs.writeFileSync(f, JSON.stringify(original));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "viva-retired-"));
  fs.writeFileSync(path.join(dir, "deployment.bad.json"), "{");
  const code = await runVerify(f, async () => verify(original, { ...verifyDepsWith(stubClient(), v2, served, undefined, readRetiredPins(dir, 5042002)), readChain: async () => chainPart(original) }), () => {});
  assert.equal(code, EXIT.COULD_NOT_RUN);
});
