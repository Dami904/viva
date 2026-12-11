// The site lists testnet rounds, then mainnet rounds, each by number, and opens on the last.

import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { siteRounds } from "../scripts/round-order.mjs";

test("testnet rounds by number, then mainnet rounds by number; other files are left out", () => {
  const files = ["mainnet-round-2.bundle.json", "round-10.bundle.json", "README.md", "round-2.bundle.json", "mainnet-round-1.bundle.json", "round-1.bundle.json", "tampered"];
  assert.deepEqual(siteRounds(files), ["round-1.bundle.json", "round-2.bundle.json", "round-10.bundle.json", "mainnet-round-1.bundle.json", "mainnet-round-2.bundle.json"]);
});

test("the committed examples open on mainnet round 1", () => {
  assert.equal(siteRounds(fs.readdirSync("examples")).at(-1), "mainnet-round-1.bundle.json");
});
