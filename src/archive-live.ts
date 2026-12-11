// `viva archive` wired to the real Morse CLI, Sui GraphQL and Walrus aggregator. The rules live in src/archive-ops.ts.

import path from "node:path";
import { fetchGql } from "./archive-gql.js";
import { archiveBundle, type ArchiveResult } from "./archive-ops.js";
import { sealedHome } from "./journal.js";
import { morseProfile } from "./storage.js";
import { fetchBlob, runMorse, WALRUS_NETWORK } from "./walrus.js";
import { network } from "./network.js";

/** Sui GraphQL per network (JSON-RPC is gone from public fullnodes: docs/API_NOTES.md). */
export const SUI_GRAPHQL: Record<string, string> = {
  testnet: "https://graphql.testnet.sui.io/graphql",
  mainnet: "https://graphql.mainnet.sui.io/graphql",
};

/** `epochs` overrides VIVA_EPOCHS for this upload: the archive copy can be kept for a different time than round files. */
export function archive(file: string, text: string, epochs?: string): Promise<ArchiveResult> {
  if (epochs !== undefined && !/^[1-9][0-9]*$/.test(epochs)) throw new Error(`--epochs must be a whole number of Walrus epochs, not ${JSON.stringify(epochs)}`);
  return archiveBundle(
    {
      network: WALRUS_NETWORK,
      epochs: epochs ?? network().epochs,
      gql: fetchGql(SUI_GRAPHQL[WALRUS_NETWORK]!),
      publication: async () => {
        const s = JSON.parse(await runMorse(["--json", "--network", WALRUS_NETWORK, "--profile", morseProfile(WALRUS_NETWORK), "status"])) as { publication?: string };
        if (!s.publication) throw new Error(`Morse profile ${morseProfile(WALRUS_NETWORK)} has no publication; see README "Mainnet"`);
        return s.publication;
      },
      readBlob: fetchBlob,
      morse: runMorse,
      pendingFile: path.join(sealedHome(), "archive-pending.json"),
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    },
    file,
    text,
  );
}
