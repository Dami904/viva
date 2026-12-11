// Sweeping a helper wallet back to main: on Arc, USDC is also the gas token, so the transfer must leave its own fee.

import assert from "node:assert/strict";
import { test } from "node:test";
import { SWEEP_GAS_LIMIT, sweepAmount, sweepRequest } from "../src/tx.js";

const GWEI = 1_000_000_000n;

test("a sweep keeps back the fee for its own transfer, rounded up to a whole USDC unit", () => {
  const fee = 25n * GWEI;
  const reserveWei = SWEEP_GAS_LIMIT * fee;
  const reserve = (reserveWei + 10n ** 12n - 1n) / 10n ** 12n; // 18 decimals of gas -> 6 decimals of USDC, rounded up
  assert.equal(sweepAmount(134_666n, fee), 134_666n - reserve);
  assert.ok(sweepAmount(134_666n, fee) < 134_666n, "never the whole balance");
});

test("the reserve covers a measured Arc USDC transfer (73,926 gas) with room to spare", () => {
  assert.ok(SWEEP_GAS_LIMIT >= 2n * 73_926n);
});

test("a wallet holding no more than the reserve sweeps nothing", () => {
  const fee = 25n * GWEI;
  const reserve = (SWEEP_GAS_LIMIT * fee + 10n ** 12n - 1n) / 10n ** 12n;
  assert.equal(sweepAmount(reserve, fee), 0n);
  assert.equal(sweepAmount(reserve - 1n, fee), 0n);
  assert.equal(sweepAmount(0n, fee), 0n);
  assert.equal(sweepAmount(reserve + 1n, fee), 1n);
});

test("a higher fee keeps back more", () => {
  assert.ok(sweepAmount(1_000_000n, 100n * GWEI) < sweepAmount(1_000_000n, 25n * GWEI));
});

test("the sweep request fixes gas and fees, and the most it can be charged fits in what it leaves behind", () => {
  const fees = { maxFeePerGas: 37n * GWEI, maxPriorityFeePerGas: 1n * GWEI };
  for (const balance of [5_000n, 29_185n, 134_666n, 10_000_000n]) {
    const req = sweepRequest(balance, fees);
    if (req === null) {
      assert.equal(sweepAmount(balance, fees.maxFeePerGas), 0n);
      continue;
    }
    assert.equal(req.gas, SWEEP_GAS_LIMIT, "a fixed gas limit, never an estimate");
    assert.equal(req.maxFeePerGas, fees.maxFeePerGas, "signed with the same fee the reserve was sized from");
    assert.equal(req.maxPriorityFeePerGas, fees.maxPriorityFeePerGas);
    const worstFee = (req.gas * req.maxFeePerGas + 10n ** 12n - 1n) / 10n ** 12n;
    assert.ok(req.amount + worstFee <= balance, `balance ${balance}: amount ${req.amount} + fee ${worstFee}`);
  }
});

test("no sweep request when the balance can't cover the fee", () => {
  assert.equal(sweepRequest(0n, { maxFeePerGas: 25n * GWEI, maxPriorityFeePerGas: 0n }), null);
});
