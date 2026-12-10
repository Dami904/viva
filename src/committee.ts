// A scoring committee member's one-time Lamport keys (src/lamport.ts), kept under the member's private directory.
//
// A member makes a fresh key for each round: a random label plus the member's secret seed. The sponsor puts the
// key's commitment in createRound. When the member signs a result, the digest is written to disk (durably, once)
// BEFORE the signature is returned. A second, different digest for the same label is refused: signing two
// different digests would reveal enough of the key for anyone to forge it.

import { randomBytes } from "node:crypto";
import type { Hex } from "viem";
import { lamportKeys, lamportSign, type LamportSig } from "./lamport.js";
import { writeOnce, readState, StateExistsError } from "./private-state.js";

export class AlreadySignedError extends Error {
  constructor(
    readonly label: Hex,
    readonly signed: Hex,
    readonly asked: Hex,
  ) {
    super(`key ${label} already signed ${signed}; refusing to sign ${asked} too (a one-time key signs one result, ever)`);
    this.name = "AlreadySignedError";
  }
}

const keyFile = (label: Hex) => `lamport-key-${label.slice(2, 18)}.json`;
const signedFile = (label: Hex) => `lamport-signed-${label.slice(2, 18)}.json`;

/** Make a new one-time key. Returns its label (keep it) and commitment (give it to the sponsor). */
export function newCommitteeKey(dir: string, seed: Hex): { label: Hex; commitment: Hex } {
  const label = `0x${randomBytes(32).toString("hex")}` as Hex;
  const { commitment } = lamportKeys(seed, label);
  writeOnce(dir, keyFile(label), { label, commitment, createdAt: new Date().toISOString() });
  return { label, commitment };
}

/** Sign `digest` with the key `label`, at most one digest per key, ever. */
export function signOnce(dir: string, seed: Hex, label: Hex, digestIn: Hex, sign: typeof lamportSign = lamportSign): LamportSig {
  // Checked before anything is recorded: a malformed digest must not use up the key.
  if (typeof digestIn !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(digestIn)) throw new Error(`the digest must be a 32-byte hex value, got ${String(digestIn)}`);
  const digest = digestIn.toLowerCase() as Hex;
  const key = readState<{ label: Hex; commitment: Hex }>(dir, keyFile(label));
  if (!key || key.label.toLowerCase() !== label.toLowerCase()) throw new Error(`no key with label ${label} in ${dir}`);
  const keys = lamportKeys(seed, label);
  if (keys.commitment.toLowerCase() !== key.commitment.toLowerCase()) throw new Error(`the seed does not match key ${label}`);
  try {
    writeOnce(dir, signedFile(label), { label, digest, signedAt: new Date().toISOString() });
  } catch (e) {
    if (!(e instanceof StateExistsError)) throw e;
    const prior = readState<{ digest: Hex }>(dir, signedFile(label));
    if (!prior || prior.digest.toLowerCase() !== digest.toLowerCase()) throw new AlreadySignedError(label, prior?.digest ?? "0x", digest);
  }
  return sign(keys, digest); // only after the record is on disk
}
