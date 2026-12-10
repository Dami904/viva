// The Gemini solver against a fake API.

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, test } from "node:test";
import type { Address, Hex } from "viem";
import { contentHash } from "../src/core.js";
import type { PublicQuestion } from "../src/exam.js";
import * as ops from "../src/round-ops.js";
import { ATTEMPTS, gemini, GeminiRefused, makePost, promptFor, readAnswer, type GeminiDeps } from "../src/solvers/gemini-ops.js";

beforeEach(() => {
  process.env.SEALED_QUIET = "1";
});

const ok = (text: string, extra: object = {}) => ({ status: 200, json: { candidates: [{ content: { parts: [{ text }] }, finishReason: "STOP", ...extra }] } });
const qs: PublicQuestion[] = [
  { prompt: "Which?", type: "exact", choices: ["a) x", "b) y"] },
  { prompt: "How many?", type: "numeric", unit: "seconds" },
];

function fake(responses: ({ status: number; json: unknown } | Error)[], over: Partial<GeminiDeps> = {}) {
  const sent: unknown[] = [];
  const waits: number[] = [];
  const d: GeminiDeps = {
    post: async (_m, body) => {
      sent.push(body);
      const r = responses.shift();
      if (!r) throw new Error("no more responses");
      if (r instanceof Error) throw r;
      return r;
    },
    sleep: async (ms) => void waits.push(ms),
    random: () => 0,
    ...over,
  };
  return { d, sent, waits };
}
const answersOf = async (d: GeminiDeps) => {
  const r = await gemini(d, "m").solve(qs);
  return Array.isArray(r) ? { answers: r, notes: [] } : r;
};

test("one request per question, answers in order", async () => {
  const f = fake([ok("B"), ok("12")]);
  assert.deepEqual((await answersOf(f.d)).answers, ["B", "12"]);
  assert.equal(f.sent.length, 2);
});

test("thinking parts are not part of the answer", () => {
  const json = { candidates: [{ finishReason: "STOP", content: { parts: [{ text: "let me think... it's A", thought: true }, { text: "B" }] } }] };
  assert.deepEqual(readAnswer(json), { text: "B" });
});

test("reading a 200: a safety or recitation stop is a refusal; anything else odd is not an answer", () => {
  assert.deepEqual(readAnswer({ promptFeedback: { blockReason: "SAFETY" } }), { declined: "prompt blocked (SAFETY)" });
  assert.deepEqual(readAnswer(ok("x", { finishReason: "RECITATION" }).json), { declined: "stopped (RECITATION)" });
  assert.deepEqual(readAnswer({ promptFeedback: { blockReason: "OTHER" } }), { odd: "prompt blocked (OTHER)" });
  assert.deepEqual(readAnswer({ candidates: [] }), { odd: "no candidates" });
  assert.deepEqual(readAnswer(ok("B", { finishReason: "MAX_TOKENS" }).json), { odd: "finish reason MAX_TOKENS" });
  assert.deepEqual(readAnswer(ok("B", { finishReason: undefined }).json), { odd: "finish reason missing" });
  assert.deepEqual(readAnswer(ok("  ").json), { odd: "empty answer" });
  assert.deepEqual(readAnswer(null), { odd: "no candidates" });
});

test("a refusal is asked once more, then recorded as a blank with the reason", async () => {
  const blocked = { status: 200, json: { promptFeedback: { blockReason: "SAFETY" } } };
  const f = fake([blocked, blocked, ok("3")]);
  const r = await answersOf(f.d);
  assert.deepEqual(r.answers, ["", "3"]);
  assert.equal(r.notes[0], "m declined: prompt blocked (SAFETY)");
  assert.equal(f.sent.length, 3);
});

test("a refusal that clears on the second ask gives the real answer", async () => {
  const f = fake([{ status: 200, json: { promptFeedback: { blockReason: "SAFETY" } } }, ok("B"), ok("3")]);
  assert.deepEqual((await answersOf(f.d)).answers, ["B", "3"]);
});

test("an odd 200 that never clears fails the entry instead of saving a blank", async () => {
  const f = fake(Array.from({ length: ATTEMPTS }, () => ok("B", { finishReason: "MAX_TOKENS" })));
  await assert.rejects(answersOf(f.d), /question 1: no answer after 5 attempt\(s\).*MAX_TOKENS.*Nothing was saved/);
});

test("a 200 whose body can't be read is retried, never taken as a blank", async () => {
  const f = fake([Object.assign(new Error("terminated"), { name: "TypeError" }), ok("B"), ok("3")]);
  assert.deepEqual((await answersOf(f.d)).answers, ["B", "3"]);
  assert.deepEqual(f.waits, [1000]);
});

test("408, 429, 5xx and network errors are retried with backoff; then it gives up", async () => {
  const f = fake([{ status: 408, json: {} }, { status: 429, json: {} }, new Error("ECONNRESET"), { status: 503, json: null }, ok("B"), ok("1")]);
  assert.deepEqual((await answersOf(f.d)).answers, ["B", "1"]);
  assert.deepEqual(f.waits, [1000, 2000, 4000, 8000]);
  const g = fake(Array.from({ length: ATTEMPTS }, () => ({ status: 500, json: {} })));
  await assert.rejects(answersOf(g.d), /after 5 attempt/);
  assert.equal(g.sent.length, ATTEMPTS);
});

test("backoff jitter stays under half a second", async () => {
  const f = fake([{ status: 503, json: {} }, ok("B"), ok("1")], { random: () => 0.999 });
  await answersOf(f.d);
  assert.deepEqual(f.waits, [1499]);
});

test("the solve deadline stops retries that would run past it", async () => {
  let t = 0;
  const f = fake([{ status: 503, json: {} }, { status: 503, json: {} }], { now: () => t, sleep: async (ms) => void (t += ms) });
  await assert.rejects(gemini(f.d, "m", 2500).solve(qs), /no answer after 2 attempt/);
});

test("400, 403 and 404 are not retried", async () => {
  for (const status of [400, 403, 404]) {
    const f = fake([{ status, json: { error: { message: "nope" } } }]);
    await assert.rejects(answersOf(f.d), (e: Error) => e instanceof GeminiRefused && e.message.includes(`HTTP ${status}: nope`));
    assert.equal(f.sent.length, 1);
  }
});

test("the prompt carries the choices and the unit rule", () => {
  assert.match(promptFor(qs[0]!, 1, 2), /- b\) y/);
  assert.match(promptFor(qs[1]!, 2, 2), /without writing the unit/);
});

// ── the HTTP call ──

const KEY = "SENTINEL-KEY-1234567890";

test("the key goes only in the header: never in the URL, an error or a log line", async () => {
  const seen: { url: string; headers: Record<string, string> }[] = [];
  const lines: string[] = [];
  const origErr = process.stderr.write.bind(process.stderr);
  delete process.env.SEALED_QUIET;
  process.stderr.write = ((chunk: string) => (lines.push(String(chunk)), true)) as typeof process.stderr.write;
  try {
    const responses = [
      { status: 400, ok: false, json: async () => ({ error: { message: "API key not valid" } }) },
      { status: 503, ok: false, json: async () => { throw new Error("bad body"); } },
    ];
    const post = makePost(() => KEY, async (url, init) => {
      seen.push({ url, headers: init.headers });
      const r = responses.shift();
      if (!r) throw new Error("timeout");
      return r;
    });
    const d: GeminiDeps = { post, sleep: async () => {}, random: () => 0 };
    const errors: string[] = [];
    await gemini(d, "gemini-x/../evil").solve(qs).catch((e: Error) => errors.push(e.message));
    await gemini(d, "m", 1).solve(qs).catch((e: Error) => errors.push(e.message));
    assert.ok(seen.length >= 2);
    for (const s of seen) {
      assert.equal(s.headers["x-goog-api-key"], KEY);
      assert.ok(!s.url.includes(KEY));
    }
    assert.ok(seen[0]!.url.includes("gemini-x%2F..%2Fevil:generateContent"), "the model name is escaped in the URL");
    for (const text of [...errors, ...lines]) assert.ok(!text.includes(KEY), text);
  } finally {
    process.stderr.write = origErr;
    process.env.SEALED_QUIET = "1";
  }
});

test("an unreadable 2xx body throws (so it is retried); an unreadable error body doesn't", async () => {
  const bad = (status: number) => makePost(() => KEY, async () => ({ status, ok: status < 300, json: async () => { throw new Error("cut off"); } }));
  await assert.rejects(bad(200)("m", {}), /cut off/);
  assert.deepEqual(await bad(500)("m", {}), { status: 500, json: null });
});

test("the key is read at the first request, not before: resuming a saved entry needs no key", async () => {
  let reads = 0;
  const post = makePost(() => (reads++, KEY), async () => ({ status: 200, ok: true, json: async () => ({}) }));
  assert.equal(reads, 0);
  await post("m", {});
  assert.equal(reads, 1);
});

// ── into the transcript ──

test("a blank answer's reason reaches the transcript and the entry's notes", async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "viva-gem-"));
  const qBytes = new TextEncoder().encode(JSON.stringify({ format: "sealed-questions-v1", title: "t", questions: qs }, null, 2) + "\n");
  const zero = `0x${"0".repeat(64)}` as Hex;
  let committed = false;
  const d: ops.RoundDeps<{ address: Address }> = {
    domain: { chainId: 1, contract: "0x00000000000000000000000000000000000000cc" },
    home,
    now: async () => 0n,
    getRound: async () => ({ stake: 1n }) as ops.RoundView,
    getSections: async () => [{ isSealed: true, questionCount: 2, questionsBlobId: "q", questionsHash: contentHash(qBytes) } as ops.SectionView],
    getEntry: async () => ({ commitment: zero }) as ops.EntryView,
    claimable: async () => 0n,
    ensureAllowance: async () => {},
    send: async () => ((committed = true), { transactionHash: zero, logs: [] }),
    upload: async () => ({ blobId: "", hash: zero }),
    fetchVerified: async () => qBytes,
  };
  const blocked = { status: 200, json: { promptFeedback: { blockReason: "SAFETY" } } };
  const f = fake([blocked, blocked, ok("3")]);
  const r = await ops.enter(d, { address: "0x00000000000000000000000000000000000000e1" }, 1n, gemini(f.d, "m"));
  assert.ok(committed);
  assert.ok(r.problems.includes("question 1: m declined: prompt blocked (SAFETY)"));
  const saved = JSON.parse(fs.readFileSync(path.join(home, "1", "entry-0x00000000000000000000000000000000000000e1.json"), "utf8"));
  const transcript = JSON.parse(Buffer.from(saved.transcript, "base64").toString("utf8"));
  assert.equal(transcript.items[0].note, "m declined: prompt blocked (SAFETY)");
  assert.equal(transcript.items[0].rawOutput, "");
});
