// The same fixed inputs and expected hashes as contracts/test/Parity.t.sol. The contract must produce them
// there and src/core.ts must produce them here, so a change to hashing on either side fails a required check.
// If you change one file's vectors, change the other's. `pnpm live:parity` repeats this against the deployment.

import assert from "node:assert/strict";
import { test } from "node:test";
import { commitment, keySeal, KIND_EXACT, KIND_NUMERIC } from "../src/core.js";

const d = { chainId: 5042002, contract: "0x5ea1ed0000000000000000000000000000000001" as const };

test("keySeal matches the contract's vector", () => {
  const key = [
    { kind: KIND_EXACT, accept: ["b", "paris"], value: 0n, tolerance: 0n },
    { kind: KIND_NUMERIC, accept: [], value: 42_000_000_000n, tolerance: 500_000_000n },
  ];
  assert.equal(
    keySeal(d, 7n, 2, "0x00000000000000000000000000000000000000a1", `0x${"11".repeat(32)}`, key),
    "0x057b01c405f0b86a5b4222d71739c6f1f0a227bbb90701e813ee6d739a1d0675",
  );
});

test("commitment matches the contract's vector", () => {
  assert.equal(
    commitment(d, 7n, "0x00000000000000000000000000000000000000b2", `0x${"33".repeat(32)}`, ["b", "42.5", ""], `0x${"22".repeat(32)}`),
    "0x572cd229dcac247ce4effa5161524c8eb734568e449d72b1652b32cb0959533f",
  );
});
