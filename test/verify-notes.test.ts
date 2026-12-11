// The two notes that need extra reads: USDC from a setter to an entrant during the round, and questions asked
// before on the same contract. A note never changes the verdict, and a read that fails says so instead of passing.

import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import type { Hex } from "viem";
import { ORIGINAL } from "../scripts/fixtures.js";
import { chainPart, fromBase64, type Bundle } from "../src/bundle.js";
import deployment from "../src/retired/deployment.testnet.v1.json" with { type: "json" };
import { verify, type VerifyDeps } from "../src/verify.js";

const original = JSON.parse(fs.readFileSync(ORIGINAL, "utf8")) as Bundle;
const PIN = deployment.codeHash as Hex;
const base: VerifyDeps = {
  pinnedCodeHash: PIN,
  readChain: async () => structuredClone(chainPart(original)),
  codeHash: async () => PIN,
  fetchBlob: async (id) => {
    const copy = original.blobs[id];
    return copy ? { kind: "ok", bytes: fromBase64(copy) } : { kind: "missing" };
  },
};
const setter = original.sections[0]!.setter;
const entrant = original.entries[0]!.entrant;
const prompts = (JSON.parse(new TextDecoder().decode(fromBase64(original.blobs[original.sections[0]!.questionsBlobId]!))) as {
  questions: { prompt: string }[];
}).questions.map((q) => q.prompt);

test("baseline: the honest bundle is VERIFIED with neither note", async () => {
  const r = await verify(original, { ...base, usdcTransfers: async () => [], earlierQuestions: async () => ({ rounds: [], unread: 0, from: 1 }) });
  assert.equal(r.verdict, "VERIFIED");
  assert.ok(!r.warnings.some((w) => /sent .* USDC|also asked|could not check/.test(w)), JSON.stringify(r.warnings));
});

test("USDC from a setter to an entrant during the round is a note naming both and the transaction", async () => {
  let asked: unknown[] = [];
  const r = await verify(original, {
    ...base,
    usdcTransfers: async (...args) => {
      asked = args;
      return [{ from: setter, to: entrant, amount: 250_000n, tx: "0xabc" }];
    },
  });
  assert.equal(r.verdict, "VERIFIED", "a note never changes the verdict");
  const w = r.warnings.find((x) => x.includes("0.25 USDC"));
  assert.ok(w && w.includes(setter) && w.includes(entrant) && w.includes("0xabc"), JSON.stringify(r.warnings));
  assert.deepEqual(asked, [original.sections.map((s) => s.setter), original.entries.map((e) => e.entrant), original.createdBlock, original.asOfBlock]);
});

test("a failed transfer lookup is a note that the check could not run, never silence", async () => {
  const r = await verify(original, { ...base, usdcTransfers: async () => Promise.reject(new Error("rate limited")) });
  assert.equal(r.verdict, "VERIFIED");
  assert.ok(r.warnings.some((w) => /could not check .*setters to entrants.*rate limited/.test(w)), JSON.stringify(r.warnings));
});

test("a question asked in an earlier round of the same contract is a note, matched ignoring case and spacing", async () => {
  const reused = `  ${prompts[1]!.toUpperCase().replace(/ /g, "   ")} `;
  const r = await verify(original, {
    ...base,
    earlierQuestions: async () => ({ rounds: [{ roundId: 7, prompts: ["something else", reused] }], unread: 0, from: 1 }),
  });
  assert.equal(r.verdict, "VERIFIED");
  assert.ok(r.warnings.some((w) => /question 2 .*round 7/.test(w)), JSON.stringify(r.warnings));
  assert.ok(!r.warnings.some((w) => /question 1 .*round 7/.test(w)));
});

test("earlier rounds that couldn't be read, or weren't all checked, are said", async () => {
  const r = await verify(original, { ...base, earlierQuestions: async () => ({ rounds: [], unread: 2, from: 51 }) });
  assert.ok(r.warnings.some((w) => /2 earlier section/.test(w)), JSON.stringify(r.warnings));
  assert.ok(r.warnings.some((w) => /from round 51/.test(w)));
  const down = await verify(original, { ...base, earlierQuestions: async () => Promise.reject(new Error("Arc down")) });
  assert.equal(down.verdict, "VERIFIED");
  assert.ok(down.warnings.some((w) => /could not check .*earlier rounds.*Arc down/.test(w)));
});

test("a refused bundle stays refused whatever the notes say", async () => {
  const b = structuredClone(original);
  b.entries[0]!.opened!.score += 1;
  const r = await verify(b, { ...base, usdcTransfers: async () => [], earlierQuestions: async () => ({ rounds: [], unread: 0, from: 1 }) });
  assert.equal(r.verdict, "REFUSED");
});

test("the notes have an overall deadline: a read that never answers can't hold the verdict back", async () => {
  const never = () => new Promise<never>(() => {});
  const started = Date.now();
  const r = await verify(original, { ...base, notesDeadlineMs: 50, usdcTransfers: never, earlierQuestions: never });
  assert.ok(Date.now() - started < 5_000);
  assert.equal(r.verdict, "VERIFIED");
  assert.ok(r.warnings.some((w) => /could not finish .*timed out/.test(w)), JSON.stringify(r.warnings));
});
