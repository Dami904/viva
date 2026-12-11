// Sui GraphQL over fetch: the live half of src/archive.ts, kept apart so offline tests never reach the network.

import { ArchiveUnavailable, gqlData, type Gql } from "./archive.js";

/** A Gql over fetch. `endpoint` is e.g. https://graphql.mainnet.sui.io/graphql. */
export function fetchGql(endpoint: string, timeoutMs = 20_000): Gql {
  return async (query) => {
    let res: Response;
    try {
      res = await fetch(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ query }), signal: AbortSignal.timeout(timeoutMs) });
    } catch (err) {
      throw new ArchiveUnavailable(`Sui GraphQL could not be reached: ${(err as Error).message}`);
    }
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      body = "unreadable";
    }
    return gqlData(res.status, body);
  };
}
