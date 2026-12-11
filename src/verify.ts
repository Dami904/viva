// Check a round bundle. Local checks first, then Arc, then Walrus. REFUSED always beats CAN'T CERTIFY, and an
// unreachable service is never a pass: the verdict is VERIFIED only when every check actually ran and held.
// Pure: Arc and Walrus come in through VerifyDeps.

import type { Hex } from "viem";
import { type BlobResult } from "./blob.js";
import { chainPart, fromBase64, shapeProblem, type Bundle } from "./bundle.js";
import { canonicalize, commitment, contentHash, isCanonical, keyProblem, keySeal, score, settle, type Domain, type KeyItem } from "./core.js";
import { decodeJson, keyFromJson, parseQuestions } from "./exam.js";
import { RecordMissing, type ChainPart } from "./export-ops.js";

export type Verdict = "VERIFIED" | "REFUSED" | "CAN'T CERTIFY";
export type Code =
  | "bundle_invalid"
  | "answer_not_canonical"
  | "key_seal_mismatch"
  | "commitment_mismatch"
  | "score_mismatch"
  | "payout_mismatch"
  | "record_mismatch"
  | "contract_unpinned"
  | "content_hash_mismatch"
  | "content_malformed"
  | "content_unavailable"
  | "transcript_mismatch"
  | "evidence_unavailable";

const CANT: ReadonlySet<Code> = new Set(["contract_unpinned", "content_unavailable", "evidence_unavailable"]);

export interface Finding {
  code: Code;
  detail: string;
}

export interface Report {
  verdict: Verdict;
  /** Every failed check, in the order run. */
  findings: Finding[];
  warnings: string[];
  checked: string[];
  /** The block the bundle, and so the verdict, speaks for. */
  asOfBlock: number | null;
}

export interface VerifyDeps {
  /** keccak256 of the runtime code this verifier trusts. */
  pinnedCodeHash: Hex;
  /** Re-read the round from Arc as of the bundle's block. Throws if Arc can't be read. */
  readChain(b: Bundle): Promise<ChainPart>;
  /** keccak256 of the contract's runtime code at the bundle's block. Throws if Arc can't be read. */
  codeHash(b: Bundle): Promise<Hex>;
  /** Fetch one blob from Walrus. Never throws. */
  fetchBlob(blobId: string): Promise<BlobResult>;
  /** The pinned deployment's address; another address running the same build gets a note. */
  pinnedAddress?: string;
  /** Earlier versions' deployments (src/retired/). Each is trusted only at its own address, and only running its
   *  own pinned build: an old build anywhere else is refused. */
  retired?: readonly { address: string; codeHash: Hex }[];
  /**
   * USDC transfers from any of `from` to any of `to` in blocks fromBlock..toBlock. Optional; only ever adds a note.
   */
  usdcTransfers?(from: string[], to: string[], fromBlock: number, toBlock: number): Promise<{ from: string; to: string; amount: bigint; tx: string }[]>;
  /**
   * Question prompts of the same contract's earlier rounds, as of the bundle's block, from round `from` on; `unread`
   * counts earlier sections whose questions couldn't be read or didn't match their hash. Optional; only adds a note.
   */
  earlierQuestions?(b: Bundle): Promise<{ rounds: { roundId: number; prompts: string[] }[]; unread: number; from: number }>;
  /** How long the notes from further reads may take before the verdict is given without them. Default 20 s. */
  notesDeadlineMs?: number;
  /** Tests only: a stand-in for the payout rules, to prove the deposit check stands on its own. */
  settle?: typeof settle;
}

const ZERO = `0x${"0".repeat(64)}`;
const unb64 = fromBase64;

function firstDifference(a: unknown, b: unknown, at = ""): string | null {
  if (typeof a !== typeof b || Array.isArray(a) !== Array.isArray(b) || (a === null) !== (b === null)) return at || "(root)";
  if (a && typeof a === "object") {
    const ao = a as Record<string, unknown>;
    const bo = b as Record<string, unknown>;
    const keys = [...new Set([...Object.keys(ao), ...Object.keys(bo)])];
    for (const k of keys) {
      const d = firstDifference(ao[k], bo[k], `${at}${Array.isArray(a) ? `[${k}]` : `.${k}`}`);
      if (d) return d;
    }
    return null;
  }
  return a === b ? null : at || "(root)";
}

export async function verify(input: unknown, deps: VerifyDeps): Promise<Report> {
  const findings: Finding[] = [];
  const warnings: string[] = [];
  const checked: string[] = [];
  let asOfBlock: number | null = null;
  const fail = (code: Code, detail: string) => findings.push({ code, detail });
  // A check is reported as passed only if it added no finding.
  let mark = 0;
  const ok = (what: string) => {
    if (findings.length === mark) checked.push(what);
    mark = findings.length;
  };
  if (!/^0x[0-9a-fA-F]{64}$/.test(deps.pinnedCodeHash)) throw new Error("the verifier has no pinned code hash to check against");
  const done = (): Report => {
    const verdict: Verdict = findings.some((f) => !CANT.has(f.code)) ? "REFUSED" : findings.length ? "CAN'T CERTIFY" : "VERIFIED";
    // Refusals first: they are the stronger statement.
    findings.sort((x, y) => Number(CANT.has(x.code)) - Number(CANT.has(y.code)));
    return { verdict, findings, warnings, checked, asOfBlock };
  };

  // 1. Well-formed, and internally consistent where the shape alone can't say.
  const shape = shapeProblem(input);
  if (shape) {
    fail("bundle_invalid", shape);
    return done();
  }
  const b = input as Bundle;
  asOfBlock = b.asOfBlock;
  for (const [i, s] of b.sections.entries()) {
    if (s.setter.toLowerCase() !== b.terms.setters[i]!.toLowerCase() || s.questionCount !== b.terms.questionCounts[i]) {
      fail("bundle_invalid", `sections[${i}] does not match the round's terms`);
    }
    if (s.opened && s.opened.key.length !== s.questionCount) fail("bundle_invalid", `sections[${i}] key has ${s.opened.key.length} items for ${s.questionCount} questions`);
  }
  const questionCount = b.sections.reduce((n, s) => n + s.questionCount, 0);
  for (const [i, e] of b.entries.entries()) {
    if (e.opened && e.opened.answers.length !== questionCount) fail("bundle_invalid", `entries[${i}] has ${e.opened.answers.length} answers for ${questionCount} questions`);
  }
  const openedEntries = b.entries.filter((e) => e.opened).length;
  const openedSections = b.sections.filter((x) => x.opened).length;
  if (b.result.entrants !== b.entries.length) fail("bundle_invalid", `result counts ${b.result.entrants} entrants; the bundle lists ${b.entries.length}`);
  if (b.result.revealed !== openedEntries) fail("bundle_invalid", `result counts ${b.result.revealed} opened entries; the bundle has ${openedEntries}`);
  if (b.result.revealedSections !== openedSections) fail("bundle_invalid", `result counts ${b.result.revealedSections} opened keys; the bundle has ${openedSections}`);
  if (findings.length) return done();
  ok("bundle is well-formed");

  const domain: Domain = { chainId: b.chainId, contract: b.contract };
  const roundId = BigInt(b.roundId);

  // 2. Canonical answers and keys.
  const keys = new Map<number, KeyItem[]>();
  for (const [i, s] of b.sections.entries()) {
    if (!s.opened) continue;
    const key = keyFromJson(s.opened.key);
    const problem = keyProblem(key);
    if (problem) fail("answer_not_canonical", `section ${i} key: ${problem}`);
    keys.set(i, key);
  }
  for (const e of b.entries) {
    e.opened?.answers.forEach((a, q) => {
      if (!isCanonical(a)) fail("answer_not_canonical", `${e.entrant} answer ${q + 1} ${JSON.stringify(a)}`);
    });
  }
  ok("answers and keys are canonical");

  // 3. Each opened key matches its seal.
  for (const [i, s] of b.sections.entries()) {
    const key = keys.get(i);
    if (!key || !s.opened) continue;
    if (keySeal(domain, roundId, i, s.setter, s.opened.keySalt, key) !== s.keySeal) fail("key_seal_mismatch", `section ${i}`);
  }
  ok("opened keys match their seals");

  // 4. Each opened entry matches its commitment.
  for (const e of b.entries) {
    if (!e.opened) continue;
    if (commitment(domain, roundId, e.entrant, e.opened.salt, e.opened.answers, e.opened.transcriptHash) !== e.commitment) {
      fail("commitment_mismatch", e.entrant);
    }
  }
  ok("opened entries match their commitments");

  // 5. Scores, recomputed from the opened keys. A section whose key never opened scores nothing.
  const rules: (KeyItem | null)[] = b.sections.flatMap((s, i) => keys.get(i) ?? Array<null>(s.questionCount).fill(null));
  for (const e of b.entries) {
    if (!e.opened) continue;
    const got = score(rules, e.opened.answers);
    if (got !== e.opened.score) fail("score_mismatch", `${e.entrant}: recorded ${e.opened.score}, recomputed ${got}`);
  }
  ok("scores recomputed");

  // 6. Winners and payouts follow the rules and add up to what was paid in.
  const settled = b.finalized || b.cancelled;
  const recorded = new Map(b.payouts.map((p) => [p.account.toLowerCase(), BigInt(p.amount)]));
  if (settled) {
    const s = (deps.settle ?? settle)({
      sponsor: b.terms.sponsor,
      prize: BigInt(b.terms.prize),
      stake: BigInt(b.terms.stake),
      bond: BigInt(b.terms.bond),
      cancelled: b.cancelled,
      sections: b.sections.map((x) => ({ setter: x.setter, isSealed: x.keySeal !== ZERO, keyRevealed: x.opened !== null })),
      entrants: b.entries.map((e) => ({ address: e.entrant, revealed: e.opened !== null, score: e.opened ? score(rules, e.opened.answers) : 0 })),
    });
    const accounts = new Set([...s.owed.keys(), ...recorded.keys()]);
    for (const a of accounts) {
      if ((s.owed.get(a) ?? 0n) !== (recorded.get(a) ?? 0n)) fail("payout_mismatch", `${a}: rules give ${s.owed.get(a) ?? 0n}, bundle records ${recorded.get(a) ?? 0n}`);
    }
    const sealed = b.sections.filter((x) => x.keySeal !== ZERO).length;
    const paidIn = BigInt(b.terms.prize) + BigInt(b.terms.bond) * BigInt(sealed) + BigInt(b.terms.stake) * BigInt(b.entries.length);
    const paidOut = [...recorded.values()].reduce((x, y) => x + y, 0n);
    if (paidIn !== paidOut) fail("payout_mismatch", `paid in ${paidIn}, owed out ${paidOut}`);
    if (b.finalized && (s.bestScore !== b.result.bestScore || s.winners.length !== b.result.winners)) {
      fail("payout_mismatch", `result says best ${b.result.bestScore} with ${b.result.winners} winner(s); the rules give ${s.bestScore} with ${s.winners.length}`);
    }
    ok("payouts follow the rules and sum to deposits");
  } else {
    if (recorded.size) fail("payout_mismatch", "payouts recorded for a round that is not settled");
    warnings.push("the round is not finalised yet: payouts were not checked");
  }

  // 7, 8, 11. The Arc record. An outage here is CAN'T CERTIFY, never a pass.
  const retiredPin = deps.retired?.find((p) => p.address.toLowerCase() === b.contract.toLowerCase());
  let chain: ChainPart | null = null;
  try {
    const [c, code] = await Promise.all([deps.readChain(b), deps.codeHash(b)]);
    chain = c;
    const want = (retiredPin ?? { codeHash: deps.pinnedCodeHash }).codeHash;
    if (code.toLowerCase() !== want.toLowerCase()) {
      fail("contract_unpinned", `code at ${b.contract} hashes to ${code}, not the ${retiredPin ? "build pinned for this retired deployment" : "pinned build"}`);
    } else checked.push(retiredPin ? "contract code is the build pinned for this retired deployment" : "contract code is the pinned build");
  } catch (err) {
    if (err instanceof RecordMissing) fail("record_mismatch", err.message);
    else fail("evidence_unavailable", `Arc could not be read: ${(err as Error).message.split("\n")[0]}`);
  }
  if (chain) {
    const diff = firstDifference(chainPart(b), chain);
    if (diff) fail("record_mismatch", `the bundle differs from Arc at ${diff}`);
    else checked.push("bundle equals the Arc record");
  }

  // 9, 10. Stored files: the bundle's copy and Walrus must both match the hash on Arc.
  if (retiredPin) {
    warnings.push(`${b.contract} is a retired deployment: this round ran on an earlier version of the contract, checked against that version's pinned build`);
  } else if (deps.pinnedAddress && deps.pinnedAddress.toLowerCase() !== b.contract.toLowerCase()) {
    warnings.push(`${b.contract} runs the pinned build but is not the pinned deployment (${deps.pinnedAddress})`);
  }

  mark = findings.length;
  const files: { id: string; hash: Hex; what: string; use?: (bytes: Uint8Array) => void }[] = [];
  const prompts: (string | undefined)[] = [];
  for (const [i, s] of b.sections.entries()) {
    const at = prompts.length;
    prompts.length += s.questionCount;
    files.push({
      id: s.questionsBlobId, hash: s.questionsHash, what: `questions of section ${i}`,
      use: (bytes) => {
        try {
          parseQuestions(bytes, s.questionCount).questions.forEach((q, j) => (prompts[at + j] = q?.prompt));
        } catch (err) {
          fail("content_malformed", `questions of section ${i}: ${(err as Error).message}`);
        }
      },
    });
    if (s.opened) files.push({ id: s.opened.reasonsBlobId, hash: s.reasonsHash, what: `reasons of section ${i}` });
  }
  for (const e of b.entries) {
    const o = e.opened;
    if (!o) continue;
    files.push({
      id: o.transcriptBlobId, hash: o.transcriptHash, what: `transcript of ${e.entrant}`,
      use: (bytes) => {
        try {
          const t = decodeJson<{ format: string; model: string; items: { rawOutput: string; canonical: string }[] }>(bytes);
          if (t.format !== "sealed-transcript-v1" || !Array.isArray(t.items)) throw new Error("not a sealed-transcript-v1 file");
          if (t.items.length !== o.answers.length) return fail("transcript_mismatch", `${e.entrant}: ${t.items.length} items for ${o.answers.length} answers`);
          t.items.forEach((it, q) => {
            if (it.canonical !== o.answers[q]) fail("transcript_mismatch", `${e.entrant} question ${q + 1}: transcript says ${JSON.stringify(it.canonical)}, committed ${JSON.stringify(o.answers[q])}`);
            else if (canonicalize(it.rawOutput).canonical !== it.canonical) fail("transcript_mismatch", `${e.entrant} question ${q + 1}: the raw output does not canonicalise to the recorded answer`);
          });
          warnings.push(`model "${t.model}" for ${e.entrant} is self-declared`);
        } catch (err) {
          fail("content_malformed", `transcript of ${e.entrant}: ${(err as Error).message}`);
        }
      },
    });
  }
  for (const f of files) {
    let good: Uint8Array | null = null;
    const copy = Object.hasOwn(b.blobs, f.id) ? b.blobs[f.id] : undefined;
    if (copy !== undefined) {
      const bytes = unb64(copy);
      if (contentHash(bytes) !== f.hash) fail("content_hash_mismatch", `${f.what}: the bundle's copy does not match the hash on Arc`);
      else good = bytes;
    }
    const net = await deps.fetchBlob(f.id);
    if (net.kind === "ok") {
      if (contentHash(net.bytes) !== f.hash) fail("content_hash_mismatch", `${f.what}: Walrus blob ${f.id} does not match the hash on Arc`);
      else good ??= net.bytes;
    } else if (good) {
      warnings.push(
        net.kind === "unavailable"
          ? `${f.what}: Walrus could not be reached; checked against the bundle's copy instead`
          : `${f.what}: Walrus blob ${f.id} is ${net.kind === "missing" ? "GONE from Walrus (expired or never stored)" : "not a valid blob ID"}; only the bundle's copy remains`,
      );
    }
    if (!good) {
      if (net.kind !== "ok") fail("content_unavailable", `${f.what}: Walrus blob ${f.id} is ${net.kind} and the bundle has no copy`);
      continue;
    }
    f.use?.(good);
  }
  ok("stored files match their hashes");

  // Warnings: things a reader should know that don't make the record wrong.
  if (b.sections.length === 1) warnings.push("solo panel: one address knew every answer");
  if (b.terms.bond === "0") warnings.push("zero bond: setters risked nothing");
  if (b.terms.commitDuration < 300) warnings.push(`short commit window (${b.terms.commitDuration} s)`);
  b.sections.forEach((s, i) => {
    if (b.opened && !s.opened && settled) warnings.push(`section ${i}'s key was never opened; it scored nothing`);
  });
  const opened = b.entries.filter((e) => e.opened);
  if (opened.length >= 2) {
    for (let q = 0; q < rules.length; q++) {
      const answers = opened.map((e) => e.opened!.answers[q]!);
      const top = answers.find((a) => a !== "" && answers.filter((x) => x === a).length * 2 > answers.length);
      if (top !== undefined && rules[q] && score([rules[q]!], [top]) === 0) warnings.push(`question ${q + 1}: most entrants answered "${top}", which the key marks wrong`);
    }
  }
  // The verdict never waits on an optional note for long: past the deadline it is given, and the gap is said.
  const notes: string[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  const finished = await Promise.race([
    notesFromMoreReads(b, deps, prompts, notes).then(() => true),
    new Promise<false>((r) => (timer = setTimeout(() => r(false), deps.notesDeadlineMs ?? 20_000))),
  ]);
  clearTimeout(timer);
  warnings.push(...notes);
  if (!finished) warnings.push("could not finish checking for setter-to-entrant USDC and reused questions: timed out");
  return done();
}

/**
 * The notes that need reads beyond the round itself. Each only ever adds a note: a read that fails says the check
 * couldn't run, so a missing note never means "checked and clean" unless the check ran.
 */
async function notesFromMoreReads(b: Bundle, deps: VerifyDeps, prompts: (string | undefined)[], warnings: string[]) {
  const setters = b.sections.map((s) => s.setter);
  const entrants = b.entries.map((e) => e.entrant);
  if (deps.usdcTransfers && setters.length && entrants.length) {
    try {
      for (const t of await deps.usdcTransfers(setters, entrants, b.createdBlock, b.asOfBlock)) {
        warnings.push(`setter ${t.from} sent ${formatUsdc(t.amount)} USDC to entrant ${t.to} during the round (tx ${t.tx}): a setter knows the key`);
      }
    } catch (err) {
      warnings.push(`could not check for USDC sent from setters to entrants: ${firstLine(err)}`);
    }
  }
  const mine = new Map<string, number>();
  prompts.forEach((p, i) => p && !mine.has(norm(p)) && mine.set(norm(p), i));
  if (deps.earlierQuestions && mine.size) {
    try {
      const earlier = await deps.earlierQuestions(b);
      const seen = new Map<number, number>();
      for (const r of earlier.rounds) for (const p of r.prompts) {
        const i = mine.get(norm(p));
        if (i !== undefined && !seen.has(i)) seen.set(i, r.roundId);
      }
      for (const [i, round] of [...seen].sort((x, y) => x[0] - y[0])) warnings.push(`question ${i + 1} was also asked in round ${round} of this contract`);
      if (earlier.unread) warnings.push(`questions of ${earlier.unread} earlier section(s) could not be read, so reuse was not checked against them`);
      if (earlier.from > 1) warnings.push(`question reuse was checked against earlier rounds from round ${earlier.from} on`);
    } catch (err) {
      warnings.push(`could not check questions against earlier rounds: ${firstLine(err)}`);
    }
  }
}

const firstLine = (err: unknown) => (err as Error).message.split(/\r?\n/)[0];
const norm = (p: string) => p.toLowerCase().replace(/\s+/g, " ").trim();
const formatUsdc = (v: bigint) => {
  const frac = (v % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return frac ? `${v / 1_000_000n}.${frac}` : `${v / 1_000_000n}`;
};
