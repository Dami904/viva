// Live wiring for `viva export`, `viva verify` and `viva restore`: Arc through the public client, Walrus through
// the aggregator. Reads only, except restoreBundle with apply, which uploads to Walrus. Nothing here signs.

import fs from "node:fs";
import path from "node:path";
import type { Hex, PublicClient } from "viem";
import type { Bundle } from "./bundle.js";
import { exportWith, verifyWith, type Pin } from "./chain-reader.js";
import { deployment, publicClient } from "./chain.js";
import { sealedHome } from "./journal.js";
import { restore } from "./restore-ops.js";
import type { Report } from "./verify.js";
import { fetchBlob, upload } from "./walrus.js";

const client = publicClient as unknown as PublicClient;
const pin = (): Pin => {
  const d = deployment();
  return { address: d.address, deployBlock: d.deployBlock, codeHash: d.codeHash };
};
const localCopy = (hash: Hex) => {
  const f = path.join(sealedHome(), "blobs", `${hash}.bin`);
  return fs.existsSync(f) ? new Uint8Array(fs.readFileSync(f)) : null;
};

export const exportBundle = (roundId: bigint): Promise<Bundle> =>
  exportWith(client, pin(), roundId, fetchBlob, localCopy, (m) => console.error(`warning: ${m}`));

export const verifyBundle = (input: unknown): Promise<Report> => verifyWith(client, pin(), input, fetchBlob);

/** Re-upload the stored files Walrus has lost. Spends WAL only with apply. */
export const restoreBundle = (b: Bundle, opts: { apply: boolean }) => restore({ fetchBlob, upload: (label, bytes) => upload(label, bytes) }, b, opts);
