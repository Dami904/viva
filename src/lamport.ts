// Lamport one-time signatures over keccak256, checked on Arc by contracts/src/Lamport.sol.
//
// Security rests only on keccak256 being one-way, so it holds against quantum computers (Grover leaves 128 bits).
// ONE-TIME: a key may sign one digest, ever. Signing two different digests reveals both secrets for every bit where
// they differ, and anyone could then forge signatures on other digests. Keys are derived per round (the label), and
// the caller must refuse to sign a second digest with the same key.
//
// Key: secret[j][b] = keccak256(abi.encode(TAG, seed, label, j, b)) for bit j in 0..255 and b in {0,1};
//      public[j][b] = keccak256(secret[j][b]); commitment = keccak256(public[0][0] ‖ public[0][1] ‖ … ‖ public[255][1]).
// Bit j of a digest is bit (255 - j) of it read as a big-endian number (bit 0 is the most significant).
// Signature: revealed[j] = secret[j][bit j]; other[j] = public[j][1 - bit j].

import { keccak256, encodeAbiParameters, concat, toBytes, type Hex } from "viem";

export const LAMPORT_TAG: Hex = keccak256(toBytes("viva-lamport-1"));
const WORD = /^0x[0-9a-fA-F]{64}$/;

export interface LamportKeys {
  secret: [Hex, Hex][];
  public: [Hex, Hex][];
  commitment: Hex;
}

export interface LamportSig {
  revealed: Hex[];
  other: Hex[];
}

export function lamportKeys(seed: Hex, label: Hex): LamportKeys {
  if (!WORD.test(seed) || !WORD.test(label)) throw new Error("lamportKeys: seed and label must be 32 bytes");
  const secret: [Hex, Hex][] = [];
  const pub: [Hex, Hex][] = [];
  for (let j = 0; j < 256; j++) {
    const pair = [0, 1].map((b) =>
      keccak256(
        encodeAbiParameters(
          [{ type: "bytes32" }, { type: "bytes32" }, { type: "bytes32" }, { type: "uint256" }, { type: "uint256" }],
          [LAMPORT_TAG, seed, label, BigInt(j), BigInt(b)],
        ),
      ),
    ) as [Hex, Hex];
    secret.push(pair);
    pub.push([keccak256(pair[0]), keccak256(pair[1])]);
  }
  return { secret, public: pub, commitment: keccak256(concat(pub.flat())) };
}

function bitsOf(digest: Hex): number[] {
  const n = BigInt(digest);
  return Array.from({ length: 256 }, (_, j) => Number((n >> BigInt(255 - j)) & 1n));
}

export function lamportSign(keys: LamportKeys, digest: Hex): LamportSig {
  if (!WORD.test(digest)) throw new Error("lamportSign: digest must be 32 bytes");
  const bits = bitsOf(digest);
  return {
    revealed: bits.map((b, j) => keys.secret[j]![b]!),
    other: bits.map((b, j) => keys.public[j]![1 - b]!),
  };
}

/** True only for a well-formed signature by the key behind `commitment` on exactly `digest`. Never throws. */
export function lamportVerify(commitment: Hex, digest: Hex, sig: LamportSig): boolean {
  if (!WORD.test(commitment) || !WORD.test(digest) || typeof sig !== "object" || sig === null) return false;
  const { revealed, other } = sig;
  if (!Array.isArray(revealed) || !Array.isArray(other) || revealed.length !== 256 || other.length !== 256) return false;
  if (![...revealed, ...other].every((w) => typeof w === "string" && WORD.test(w))) return false;
  const bits = bitsOf(digest);
  const words: Hex[] = [];
  for (let j = 0; j < 256; j++) {
    const shown = keccak256(revealed[j]!);
    words.push(...((bits[j] === 0 ? [shown, other[j]!] : [other[j]!, shown]) as Hex[]));
  }
  return keccak256(concat(words)).toLowerCase() === commitment.toLowerCase();
}
