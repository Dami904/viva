// Tampered fixtures: the real round-1 bundle with one change each, and the verdict each must get.
// `pnpm fixtures` writes examples/tampered/; test/verify.test.ts checks the files are current and runs them.
// Offline: reads and writes local files only.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { Bundle } from "../src/bundle.js";
import { keySeal } from "../src/core.js";
import { keyFromJson } from "../src/exam.js";
import type { Code, Verdict } from "../src/verify.js";

/** What the verifier sees besides the bundle. "honest" replays the real Arc and Walrus records. */
export type Evidence = "honest" | "rpc-down" | "walrus-down" | "other-pin";

export interface Fixture {
  name: string;
  change: string;
  evidence: Evidence;
  /** null = the original bundle, unchanged */
  bundle: Bundle | null;
  /** If true, the bundle carries no copies of stored files. */
  noCopies?: boolean;
  expect: { verdict: Verdict; code: Code | null };
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const ORIGINAL = path.join(root, "examples", "round-1.bundle.json");
export const OUT = path.join(root, "examples", "tampered");

const b64 = (s: string) => Buffer.from(s).toString("base64");
const text = (s: string) => Buffer.from(s, "base64").toString("utf8");

export function makeFixtures(original: Bundle): Fixture[] {
  const edit = (f: (b: Bundle) => void): Bundle => {
    const b = structuredClone(original);
    f(b);
    // A replace() that matched nothing would make a "tampered" fixture identical to the real one.
    if (JSON.stringify(b) === JSON.stringify(original)) throw new Error("a fixture edit changed nothing");
    return b;
  };
  const s0 = original.sections[0]!;
  const questionsId = s0.questionsBlobId;
  const transcriptId = original.entries[0]!.opened!.transcriptBlobId;
  return [
    { name: "honest", change: "None: the real bundle", evidence: "honest", bundle: null, expect: { verdict: "VERIFIED", code: null } },
    { name: "edited-answer", change: "One revealed answer changed", evidence: "honest",
      bundle: edit((b) => void (b.entries[1]!.opened!.answers[2] = "6")), expect: { verdict: "REFUSED", code: "commitment_mismatch" } },
    { name: "edited-key", change: "One key entry changed", evidence: "honest",
      bundle: edit((b) => void (b.sections[0]!.opened!.key[1]!.accept = ["c"])), expect: { verdict: "REFUSED", code: "key_seal_mismatch" } },
    { name: "widened-tolerance", change: "A numeric tolerance raised", evidence: "honest",
      bundle: edit((b) => void (b.sections[0]!.opened!.key[2]!.tolerance = "20000000000")), expect: { verdict: "REFUSED", code: "key_seal_mismatch" } },
    { name: "inflated-score", change: "A score raised by one", evidence: "honest",
      bundle: edit((b) => void (b.entries[1]!.opened!.score += 1)), expect: { verdict: "REFUSED", code: "score_mismatch" } },
    { name: "swapped-winner", change: "The prize moved to the losing entrant", evidence: "honest",
      bundle: edit((b) => {
        const [lo, hi] = [b.entries[1]!.entrant, b.entries[0]!.entrant];
        for (const p of b.payouts) p.amount = p.account === lo ? "1100000" : p.account === hi ? "100000" : p.amount;
      }), expect: { verdict: "REFUSED", code: "payout_mismatch" } },
    { name: "dropped-entry", change: "An entrant removed, with their payout", evidence: "honest",
      bundle: edit((b) => {
        const gone = b.entries.pop()!;
        b.payouts = b.payouts.filter((p) => p.account !== gone.entrant);
        b.terms.prize = (BigInt(b.terms.prize) + 100000n).toString(); // keep the sums balanced, so only the record can tell
        b.result.entrants -= 1;
        b.result.revealed -= 1;
      }), expect: { verdict: "REFUSED", code: "record_mismatch" } },
    { name: "other-round-seal", change: "The section's seal replaced by one made for round 2", evidence: "honest",
      bundle: edit((b) => {
        const s = b.sections[0]!;
        s.keySeal = keySeal({ chainId: b.chainId, contract: b.contract }, 2n, 0, s.setter, s.opened!.keySalt, keyFromJson(s.opened!.key));
      }), expect: { verdict: "REFUSED", code: "record_mismatch" } },
    { name: "edited-transcript", change: "A model's output rewritten after the fact", evidence: "honest",
      bundle: edit((b) => void (b.blobs[transcriptId] = b64(text(b.blobs[transcriptId]!).replace('"rawOutput": "B"', '"rawOutput": "b"')))),
      expect: { verdict: "REFUSED", code: "content_hash_mismatch" } },
    { name: "edited-questions", change: "A question reworded", evidence: "honest",
      bundle: edit((b) => void (b.blobs[questionsId] = b64(text(b.blobs[questionsId]!).replace("decimals", "decimal places")))),
      expect: { verdict: "REFUSED", code: "content_hash_mismatch" } },
    { name: "uppercase-answer", change: "A non-canonical answer", evidence: "honest",
      bundle: edit((b) => void (b.entries[0]!.opened!.answers[1] = "B")), expect: { verdict: "REFUSED", code: "answer_not_canonical" } },
    { name: "malformed", change: "A field replaced with the wrong type", evidence: "honest",
      bundle: edit((b) => void ((b.terms as unknown as Record<string, unknown>).prize = 1)), expect: { verdict: "REFUSED", code: "bundle_invalid" } },
    { name: "unknown-contract", change: "Checked by a verifier pinned to a different contract build", evidence: "other-pin",
      bundle: null, expect: { verdict: "CAN'T CERTIFY", code: "contract_unpinned" } },
    { name: "rpc-down", change: "Arc RPC unreachable", evidence: "rpc-down", bundle: null, expect: { verdict: "CAN'T CERTIFY", code: "evidence_unavailable" } },
    { name: "walrus-down-with-copies", change: "Walrus unreachable; the bundle carries copies", evidence: "walrus-down",
      bundle: null, expect: { verdict: "VERIFIED", code: null } },
    { name: "walrus-down-no-copies", change: "Walrus unreachable and no copies in the bundle", evidence: "walrus-down",
      bundle: null, noCopies: true, expect: { verdict: "CAN'T CERTIFY", code: "content_unavailable" } },
    { name: "rpc-down-and-tampered", change: "Arc unreachable, and an answer changed", evidence: "rpc-down",
      bundle: edit((b) => void (b.entries[1]!.opened!.answers[2] = "6")), expect: { verdict: "REFUSED", code: "commitment_mismatch" } },
  ];
}

export function fixtureFiles(original: Bundle): Map<string, string> {
  const files = new Map<string, string>();
  const manifest = makeFixtures(original).map((f) => {
    let bundle = f.bundle ?? original;
    if (f.noCopies) bundle = { ...bundle, blobs: {} };
    const file = f.bundle || f.noCopies ? `${f.name}.json` : "../round-1.bundle.json";
    if (f.bundle || f.noCopies) files.set(`${f.name}.json`, JSON.stringify(bundle, null, 2) + "\n");
    return { name: f.name, file, change: f.change, evidence: f.evidence, expect: f.expect };
  });
  files.set("manifest.json", JSON.stringify(manifest, null, 2) + "\n");
  return files;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const original = JSON.parse(fs.readFileSync(ORIGINAL, "utf8")) as Bundle;
  fs.mkdirSync(OUT, { recursive: true });
  for (const [name, body] of fixtureFiles(original)) fs.writeFileSync(path.join(OUT, name), body);
  console.log(`wrote ${fixtureFiles(original).size} files to ${path.relative(root, OUT)}`);
}
