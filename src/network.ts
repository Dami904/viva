// Which network Viva runs on. Testnet unless VIVA_NETWORK=mainnet, exactly. Each network has its own chain,
// services, contract pins, journal, wallets and committee keys, so nothing from one is ever used on the other.

import path from "node:path";
import type { Chain } from "viem";
import { arc, arcTestnet } from "viem/chains";

export type NetworkName = "testnet" | "mainnet";

export interface Network {
  name: NetworkName;
  chain: Chain;
  chainId: number;
  rpc: string;
  explorer: string;
  /** The Walrus network Morse must upload to. */
  walrus: NetworkName;
  aggregator: string;
  /** The USDC token contracts are bound to (6-decimal ERC-20 interface). */
  usdc: `0x${string}`;
  /** Contract pin files, under src/. */
  pin: string;
  privatePin: string;
  /** Storage epochs per upload. */
  epochs: string;
  /** Where the journal, wallets, saved blobs and committee keys live, given the working directory. */
  home(cwd: string): string;
}

type Env = Record<string, string | undefined>;

const TESTNET_HOSTS = /testnet/i;
const USDC_ADDRESS = "0x3600000000000000000000000000000000000000";
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;

export function networkFrom(env: Env): Network {
  const raw = env.VIVA_NETWORK ?? "";
  if (raw === "" || raw === "testnet") {
    return {
      name: "testnet",
      chain: arcTestnet,
      chainId: arcTestnet.id,
      rpc: env.ARC_RPC || "https://rpc.testnet.arc.io",
      explorer: "https://explorer.testnet.arc.io",
      walrus: "testnet",
      aggregator: env.WALRUS_AGGREGATOR || "https://aggregator.walrus-testnet.walrus.space",
      usdc: (env.USDC || USDC_ADDRESS) as `0x${string}`,
      pin: "deployment.json",
      privatePin: "private-deployment.json",
      epochs: env.VIVA_EPOCHS || "10",
      home: (cwd) => path.join(cwd, "private"),
    };
  }
  if (raw !== "mainnet") throw new Error(`VIVA_NETWORK must be "testnet" or "mainnet", not ${JSON.stringify(raw)}`);

  const epochs = env.VIVA_EPOCHS ?? "";
  if (!/^[1-9][0-9]*$/.test(epochs)) {
    throw new Error(
      "on mainnet, set VIVA_EPOCHS to how many Walrus epochs to pay for. Mainnet epochs are far longer than testnet's, " +
        "and every upload is paid in real WAL, so there is no default.",
    );
  }
  // Mainnet has its own overrides, so a .env set up for testnet (ARC_RPC, WALRUS_AGGREGATOR) is simply not used here.
  for (const v of ["MAINNET_ARC_RPC", "MAINNET_WALRUS_AGGREGATOR"] as const) {
    if (env[v] && TESTNET_HOSTS.test(env[v]!)) throw new Error(`VIVA_NETWORK is mainnet but ${v} points at testnet (${env[v]})`);
  }
  const usdc = env.MAINNET_USDC || USDC_ADDRESS;
  if (!ADDRESS.test(usdc)) throw new Error(`MAINNET_USDC is not an address: ${JSON.stringify(usdc)}`);
  return {
    name: "mainnet",
    chain: arc,
    chainId: arc.id,
    rpc: env.MAINNET_ARC_RPC || "https://rpc.mainnet.arc.io",
    explorer: "https://explorer.arc.io",
    walrus: "mainnet",
    aggregator: env.MAINNET_WALRUS_AGGREGATOR || "https://aggregator.walrus-mainnet.walrus.space",
    usdc: usdc as `0x${string}`,
    pin: "deployment.mainnet.json",
    privatePin: "private-deployment.mainnet.json",
    epochs,
    home: (cwd) => path.join(cwd, "private", "mainnet"),
  };
}

/** A mainnet deploy goes ahead only when a person at a terminal typed "mainnet". Piped input never counts. */
export function mainnetDeployConfirmed(stdinIsTTY: boolean, answer: string): boolean {
  return stdinIsTTY && answer.trim() === "mainnet";
}

/** A deploy binds the contract to this token for good: it must call itself USDC and use 6 decimals. */
export function checkUsdcToken(symbol: string, decimals: number): void {
  if (symbol !== "USDC") throw new Error(`the token at the USDC address calls itself ${JSON.stringify(symbol)}, not "USDC"; nothing was sent`);
  if (decimals !== 6) throw new Error(`the USDC token reports ${decimals} decimals, not 6 decimals; nothing was sent`);
}

/** A contract pin is used only on the chain it was made for, so a copied testnet pin can never act on mainnet. */
export function checkPin<P extends { chainId?: number }>(pin: P, chainId: number, file: string): P {
  if (pin.chainId !== chainId) {
    throw new Error(`${file} is for chain ${pin.chainId ?? "(none)"}, but this run is on chain ${chainId}; refusing to use it`);
  }
  return pin;
}

/**
 * The network for this process, read from the environment each time, so a module that reads it before .env is
 * loaded can't fix a stale answer for everyone else. A disagreement still fails closed: transactions are checked
 * against the network at send time (src/tx.ts assertChainId).
 */
export function network(): Network {
  return networkFrom(process.env);
}
