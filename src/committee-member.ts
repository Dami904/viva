// A committee member's keys, kept in the member's own directory. Per round the member makes:
//   - a one-time Lamport signing key (src/committee.ts), whose commitment goes on Arc, and
//   - a fresh ML-KEM-768 key, whose public half goes on Arc, so a leaked key exposes one round only.
// Both are derived from a member seed that is written once and never replaced.

import { keccak256, concat, toBytes, toHex, type Hex } from "viem";
import { newCommitteeKey, signOnce } from "./committee.js";
import type { LamportSig } from "./lamport.js";
import { pqKeyPair, type PqKeyPair } from "./pq.js";
import { readState, writeOnce } from "./private-state.js";

interface SeedFile {
  seed: Hex; // 32 bytes, the member's long-term secret
}
interface RoundKeyFile {
  label: Hex;
  commitment: Hex;
  kemPublicKeyHash: Hex;
}
const SEED = "member-seed.json";
const roundFile = (label: Hex) => `member-round-${label.slice(2, 18)}.json`;

function seed(dir: string): Hex {
  let s = readState<SeedFile>(dir, SEED);
  if (!s) {
    writeOnce(dir, SEED, { seed: toHex(crypto.getRandomValues(new Uint8Array(32))) });
    s = readState<SeedFile>(dir, SEED)!;
  }
  return s.seed;
}

/** The round's ML-KEM key: 64 bytes derived from the member seed and the round key's label. */
function kemFor(memberSeed: Hex, label: Hex): PqKeyPair {
  const part = (tag: string) => toBytes(keccak256(concat([toBytes(`viva-member-kem-1/${tag}`), memberSeed, label])));
  return pqKeyPair(new Uint8Array([...part("a"), ...part("b")]));
}

/** Make this member's keys for a new round. Hand `commitment` and `kemPublicKey` to the sponsor; keep `label`. */
export function prepareMember(dir: string): { label: Hex; commitment: Hex; kemPublicKey: Uint8Array } {
  const s = seed(dir);
  const { label, commitment } = newCommitteeKey(dir, s);
  const kem = kemFor(s, label);
  writeOnce(dir, roundFile(label), { label, commitment, kemPublicKeyHash: keccak256(kem.publicKey) });
  return { label, commitment, kemPublicKey: kem.publicKey };
}

export function memberSecrets(dir: string, label: Hex): { commitment: Hex; kem: PqKeyPair } {
  const r = readState<RoundKeyFile>(dir, roundFile(label));
  const s = readState<SeedFile>(dir, SEED);
  if (!r || !s) throw new Error(`no committee keys with label ${label} in ${dir}`);
  const kem = kemFor(s.seed, label);
  if (keccak256(kem.publicKey) !== r.kemPublicKeyHash) throw new Error(`the member seed in ${dir} does not match round key ${label}`);
  return { commitment: r.commitment, kem };
}

/** Sign a result digest with this round's one-time key (at most one digest, ever). */
export function signAsMember(dir: string, label: Hex, digest: Hex): LamportSig {
  const s = readState<SeedFile>(dir, SEED);
  if (!s) throw new Error(`no member seed in ${dir}`);
  return signOnce(dir, s.seed, label, digest);
}
