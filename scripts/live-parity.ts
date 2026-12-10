// Checks that src/core.ts agrees with the deployed contract: hashing, the canonical alphabet and number
// parsing. Read-only, but needs the Arc testnet RPC, so it is a live script and not part of `pnpm test`.
// Usage: pnpm live:parity

import { keccak256, toHex, type Address, type Hex } from "viem";
import { deployment, domain, publicClient, read } from "../src/chain.js";
import { commitment, isCanonical, keySeal, KIND_EXACT, KIND_NUMERIC, parseNumber, type KeyItem } from "../src/core.js";

let seed = 7;
const rnd = (n: number) => {
  seed = (seed * 1103515245 + 12345) & 0x7fffffff;
  return seed % n;
};
const ALPHABET = "abcxyz0189.-";
const NOISE = "abz09.-AZ _,+e/";
const word = (chars: string, max: number) =>
  Array.from({ length: rnd(max + 1) }, () => chars[rnd(chars.length)]).join("");
const bytes32 = (): Hex => keccak256(toHex(`salt-${rnd(1e9)}`));
const address = (): Address => `0x${keccak256(toHex(`addr-${rnd(1e9)}`)).slice(26)}` as Address;

const d = domain();
const dep = deployment();
let checks = 0;
const fail = (what: string, detail: unknown): never => {
  console.error(`MISMATCH ${what}`, detail);
  process.exit(1);
};

// 1. The deployed code is the pinned build.
const code = await publicClient.getCode({ address: dep.address });
if (!code || keccak256(code) !== dep.codeHash) fail("code hash", { expected: dep.codeHash });
checks++;

// 2. Canonical alphabet and number parsing, on valid and invalid strings.
const strings = new Set<string>(["", "-", ".", "1.", ".5", "-0", "0.000000001", "0.0000000001", "1e5", "42"]);
strings.add("9".repeat(18));
strings.add("9".repeat(19));
strings.add("a".repeat(32));
strings.add("a".repeat(33));
while (strings.size < 160) strings.add(word(rnd(3) === 0 ? NOISE : "0123456789.-", 14));
for (const s of strings) {
  const onChainCanonical = await read<boolean>("isCanonical", [s]);
  if (onChainCanonical !== isCanonical(s)) fail("isCanonical", { s, onChainCanonical });
  const [ok, value] = await read<[boolean, bigint]>("parseNumber", [s]);
  const mine = parseNumber(s);
  if (ok !== (mine !== null) || (ok && value !== mine)) fail("parseNumber", { s, ok, value, mine });
  checks += 2;
}

// 3. Key seals, over random keys mixing both kinds.
for (let i = 0; i < 25; i++) {
  const key: KeyItem[] = Array.from({ length: 1 + rnd(6) }, () =>
    rnd(2) === 0
      ? { kind: KIND_EXACT, accept: Array.from({ length: 1 + rnd(4) }, () => word(ALPHABET, 12) || "a"), value: 0n, tolerance: 0n }
      : { kind: KIND_NUMERIC, accept: [], value: BigInt(rnd(1e9)) - 500_000_000n, tolerance: BigInt(rnd(1e6)) },
  );
  const roundId = BigInt(rnd(1000));
  const section = rnd(8);
  const setter = address();
  const salt = bytes32();
  const onChain = await read<Hex>("keySealOf", [roundId, BigInt(section), setter, salt, key]);
  if (onChain !== keySeal(d, roundId, section, setter, salt, key)) fail("keySeal", { roundId, section, key });
  checks++;
}

// 4. Entry commitments, including empty answers.
for (let i = 0; i < 25; i++) {
  const answers = Array.from({ length: 1 + rnd(10) }, () => word(ALPHABET, 12));
  const roundId = BigInt(rnd(1000));
  const entrant = address();
  const salt = bytes32();
  const transcriptHash = bytes32();
  const onChain = await read<Hex>("commitmentOf", [roundId, entrant, salt, answers, transcriptHash]);
  if (onChain !== commitment(d, roundId, entrant, salt, answers, transcriptHash)) fail("commitment", { answers });
  checks++;
}

console.log(`parity ok: ${checks} checks against ${dep.address}`);
