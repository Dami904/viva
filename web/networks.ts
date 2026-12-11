// The networks the live site can check a round on. A bundle names its chain; the site checks it against that
// chain's RPC, Walrus aggregator and pinned contract build. The verifier compares the bundle's chainId with the
// chain it actually read, so a bundle that names the wrong chain is refused, never passed.

import { arc, arcTestnet } from "viem/chains";
import type { Memo, Pin } from "../src/chain-reader.js";
import mainnetDeployment from "../src/deployment.mainnet.json" with { type: "json" };
import testnetDeployment from "../src/deployment.json" with { type: "json" };
import mainnetV1 from "../src/retired/deployment.mainnet.v1.json" with { type: "json" };
import testnetV1 from "../src/retired/deployment.testnet.v1.json" with { type: "json" };

type ChainPin = Pin & { chainId: number };

export interface SiteNet {
  name: "testnet" | "mainnet";
  /** Shown next to a round, e.g. "Arc mainnet". */
  label: string;
  chain: typeof arc | typeof arcTestnet;
  rpc: string;
  aggregator: string;
  explorer: string;
  /** The current deployment, used for reading a round by number. */
  pin: ChainPin;
  /** Earlier versions: a round that ran on one verifies against its own pinned build, at its own address. */
  retired: ChainPin[];
}

export const SITE_NETS: Record<SiteNet["name"], SiteNet> = {
  testnet: {
    name: "testnet",
    label: "Arc testnet",
    chain: arcTestnet,
    rpc: "https://rpc.testnet.arc.io",
    aggregator: "https://aggregator.walrus-testnet.walrus.space",
    explorer: "https://explorer.testnet.arc.io",
    pin: testnetDeployment as ChainPin,
    retired: [testnetV1 as ChainPin],
  },
  mainnet: {
    name: "mainnet",
    label: "Arc mainnet",
    chain: arc,
    rpc: "https://rpc.mainnet.arc.io",
    aggregator: "https://aggregator.walrus-mainnet.walrus.space",
    explorer: "https://explorer.arc.io",
    pin: mainnetDeployment as ChainPin,
    retired: [mainnetV1 as ChainPin],
  },
};

/** The network a bundle names: mainnet only for exactly chain 5042, testnet for anything else. */
export function siteNetFor(chainId: unknown): SiteNet {
  return chainId === SITE_NETS.mainnet.chain.id ? SITE_NETS.mainnet : SITE_NETS.testnet;
}

/**
 * One client and one cache per network, made on first use. Reads that can't change are cached per network, never
 * across: the same bytes have the same blob ID on both networks.
 */
export function makeLive<C>(createClient: (n: SiteNet) => C) {
  const live = new Map<SiteNet["name"], { client: C; cache: Memo }>();
  return (n: SiteNet) => {
    let x = live.get(n.name);
    if (!x) {
      x = { client: createClient(n), cache: new Map() };
      live.set(n.name, x);
    }
    return x;
  };
}

/**
 * "Testnet round 2", "Mainnet round 1", or for a round on a retired contract "Testnet v1 round 2": round numbers
 * restart with each network and each contract, so the label names both.
 */
export function roundLabel(b: { chainId?: unknown; contract: string; roundId: number | string }): string {
  const n = siteNetFor(b.chainId);
  const old = n.retired.findIndex((p) => p.address.toLowerCase() === b.contract.toLowerCase());
  return `${n.name === "mainnet" ? "Mainnet" : "Testnet"}${old >= 0 ? ` v${old + 1}` : ""} round ${b.roundId}`;
}
