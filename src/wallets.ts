// Named local wallets for the roles in a round (setters, entrants). Kept per network: private/ for testnet, private/mainnet/ for mainnet.
// Each key is created here and written once to private/wallets/<name>.json (git-ignored), never overwritten and
// never printed. "main" is the funded wallet from .env. An older single private/wallets.json is still read.

import fs from "node:fs";
import path from "node:path";
import type { Account, Address, Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { accountFromEnv, MAIN_KEY_VAR } from "./chain.js";
import { sealedHome } from "./journal.js";
import { readState, StateExistsError, writeOnce } from "./private-state.js";

type Stored = { address: Address; key: Hex };
const dir = () => path.join(sealedHome(), "wallets");
const legacy = (): Record<string, Stored> => {
  const f = path.join(sealedHome(), "wallets.json");
  return fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : {};
};

function find(name: string): Stored | null {
  return readState<Stored>(dir(), `${name}.json`) ?? legacy()[name] ?? null;
}

export function newWallet(name: string): Address {
  if (!/^[a-z0-9-]{1,24}$/.test(name) || name === "main") throw new Error(`bad wallet name "${name}" (use a-z, 0-9 and -; "main" is reserved)`);
  const existing = find(name);
  if (existing) throw new Error(`wallet "${name}" already exists (${existing.address})`);
  const key = generatePrivateKey();
  const address = privateKeyToAccount(key).address;
  try {
    writeOnce(dir(), `${name}.json`, { address, key });
  } catch (err) {
    // Another process made it first: keep theirs, which may already hold funds.
    if (err instanceof StateExistsError) return find(name)!.address;
    throw err;
  }
  return address;
}

export function account(name: string): Account {
  if (name === "main") return accountFromEnv(MAIN_KEY_VAR);
  const w = find(name);
  if (!w) throw new Error(`no wallet named "${name}". Create it with: pnpm viva wallet new ${name}`);
  return privateKeyToAccount(w.key);
}

export function ensureWallet(name: string): Address {
  if (name === "main") return account(name).address;
  return find(name)?.address ?? newWallet(name);
}

export function listWallets(): { name: string; address: Address }[] {
  const all = new Map(Object.entries(legacy()).map(([n, w]) => [n, w.address]));
  if (fs.existsSync(dir())) {
    for (const f of fs.readdirSync(dir()).filter((f) => f.endsWith(".json"))) {
      const w = readState<Stored>(dir(), f);
      if (w) all.set(f.replace(/\.json$/, ""), w.address);
    }
  }
  return [...all].map(([name, address]) => ({ name, address }));
}
