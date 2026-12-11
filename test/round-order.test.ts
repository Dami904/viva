// The site lists testnet rounds, then mainnet rounds, each by number, and opens on the last.

import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { siteRounds } from "../scripts/round-order.mjs";

test("testnet rounds by number, then mainnet rounds by number; other files are left out", () => {
  const files = ["mainnet-round-2.bundle.json", "round-10.bundle.json", "README.md", "round-2.bundle.json", "mainnet-round-1.bundle.json", "round-1.bundle.json", "tampered"];
  assert.deepEqual(siteRounds(files), ["round-1.bundle.json", "round-2.bundle.json", "round-10.bundle.json", "mainnet-round-1.bundle.json", "mainnet-round-2.bundle.json"]);
});

test("a later testnet contract's rounds (testnet-v2-round-N) come after the first contract's, before mainnet", () => {
  const files = ["mainnet-round-1.bundle.json", "testnet-v2-round-2.bundle.json", "round-2.bundle.json", "testnet-v2-round-1.bundle.json", "round-1.bundle.json"];
  assert.deepEqual(siteRounds(files), ["round-1.bundle.json", "round-2.bundle.json", "testnet-v2-round-1.bundle.json", "testnet-v2-round-2.bundle.json", "mainnet-round-1.bundle.json"]);
});

test("the committed examples open on mainnet round 1", () => {
  assert.equal(siteRounds(fs.readdirSync("examples")).at(-1), "mainnet-round-1.bundle.json");
});

test("every example the site shows parses, and its label matches its network and contract", async () => {
  const { roundLabel } = await import("../web/networks.js");
  for (const f of siteRounds(fs.readdirSync("examples"))) {
    const b = JSON.parse(fs.readFileSync(`examples/${f}`, "utf8")) as { chainId: number; contract: string; roundId: number };
    const label = roundLabel(b);
    assert.equal(label.startsWith("Mainnet"), f.startsWith("mainnet-"), `${f}: ${label}`);
    assert.equal(label.includes(" v1 "), /^round-/.test(f), `${f}: ${label} (plain round-N files are the retired v1 contract's)`);
    assert.ok(label.endsWith(` round ${b.roundId}`), `${f}: ${label}`);
  }
});
