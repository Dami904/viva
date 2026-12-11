// Walrus storage wired to the real network and the Morse CLI. The rules live in src/storage.ts.

import "dotenv/config";
import { exec, execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import { sealedHome } from "./journal.js";
import { optionalSecretFromEnv } from "./chain.js";
import { network } from "./network.js";
import { makeStorage, morseAddArgs } from "./storage.js";

const run = promisify(execFile);
const EPOCHS = network().epochs;
const UPLOAD_TIMEOUT_MS = 240_000;
const READ_TIMEOUT_MS = 30_000;

/** The Walrus network matching the Arc network. Passed to Morse on every upload, whatever profile is active. */
export const WALRUS_NETWORK = network().walrus;
export const AGGREGATOR = network().aggregator;

let morsePath: string | undefined;
async function morseCli(): Promise<string> {
  if (morsePath) return morsePath;
  if (process.env.MORSE_CLI) return (morsePath = process.env.MORSE_CLI);
  // One fixed command string with no user input in it, so running it through the shell is safe.
  const { stdout } = await promisify(exec)("npm root -g");
  const p = path.join(stdout.trim(), "@arcadiasystems", "morse-cli", "dist", "index.js");
  if (!fs.existsSync(p)) throw new Error(`Morse CLI not found at ${p}. Install it with: npm i -g @arcadiasystems/morse-cli`);
  return (morsePath = p);
}

/**
 * The environment Morse runs with. On mainnet the testnet Sui key is never passed on: Morse gets
 * MAINNET_MORSE_PRIVATE_KEY if it is set, and otherwise uses the account in its own mainnet profile.
 */
function morseEnv(): NodeJS.ProcessEnv {
  if (network().name !== "mainnet") return process.env;
  const env: NodeJS.ProcessEnv = { ...process.env };
  delete env.MORSE_PRIVATE_KEY;
  delete env.MORSE_NETWORK;
  const key = optionalSecretFromEnv("MAINNET_MORSE_PRIVATE_KEY");
  if (key) env.MORSE_PRIVATE_KEY = key;
  return env;
}

/** Run the Morse CLI with Viva's environment for this network (the archive command uses this). */
export async function runMorse(args: string[]): Promise<string> {
  const { stdout } = await run(process.execPath, [await morseCli(), ...args], { timeout: UPLOAD_TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024, env: morseEnv() });
  return stdout;
}

const storage = makeStorage({
  aggregator: AGGREGATOR,
  network: WALRUS_NETWORK,
  dir: path.join(sealedHome(), "blobs"),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  get: async (url) => {
    const res = await fetch(url, { signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
    return { status: res.status, bytes: async () => new Uint8Array(await res.arrayBuffer()), text: () => res.text() };
  },
  morseAdd: (name, file, contentType) => runMorse(morseAddArgs(WALRUS_NETWORK, name, file, contentType, EPOCHS)),
});

export const { blobUrl, fetchBlob, fetchVerified, upload, saveLocal, pending } = storage;
