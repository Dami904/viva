// Run a TypeScript entry point with VIVA_NETWORK=mainnet, the same on every OS.
// Usage (from package.json only): node scripts/on-mainnet.mjs <file.ts> [args...]
import { spawnSync } from "node:child_process";

const [file, ...args] = process.argv.slice(2);
if (!file) {
  console.error("usage: node scripts/on-mainnet.mjs <file.ts> [args...]");
  process.exit(2);
}
const r = spawnSync(process.execPath, ["--import", "tsx", file, ...args], {
  stdio: "inherit",
  env: { ...process.env, VIVA_NETWORK: "mainnet" },
});
process.exit(r.status ?? 1);
