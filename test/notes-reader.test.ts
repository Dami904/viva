// The live readers behind the verifier's extra notes, against stub Arc clients: what they ask Arc for, what they
// keep, and when they give up instead of answering.

import assert from "node:assert/strict";
import { test } from "node:test";
import type { PublicClient } from "viem";
import { EARLIER_FILE_CAP, earlierQuestionsWith, MAX_TRANSFER_QUERIES, USDC_ADDRESS, usdcTransfersWith, verifyDepsWith, type Pin } from "../src/chain-reader.js";
import { contentHash } from "../src/core.js";
import type { ChainReader } from "../src/export-ops.js";
import { LOG_SPAN } from "../src/export-ops.js";
import type { SectionView } from "../src/round-ops.js";

const S = "0x00000000000000000000000000000000000000aa";
const E = "0x00000000000000000000000000000000000000bb";
const X = "0x00000000000000000000000000000000000000cc";

test("transfers: USDC's Transfer logs from setters to entrants, in spans, and nothing an RPC adds beyond that", async () => {
  const asked: { address: string; args: unknown; fromBlock: bigint; toBlock: bigint }[] = [];
  const client = {
    getLogs: async (q: { address: string; args: unknown; fromBlock: bigint; toBlock: bigint }) => {
      asked.push(q);
      return q.fromBlock === 100n
        ? [
            { args: { from: S, to: E, value: 5n }, transactionHash: "0x01" },
            { args: { from: X, to: E, value: 9n }, transactionHash: "0x02" }, // not a setter: dropped
          ]
        : [];
    },
  } as unknown as PublicClient;
  const got = await usdcTransfersWith(client, [S.toUpperCase().replace("0X", "0x")], [E], 100n, 100n + LOG_SPAN + 10n);
  assert.deepEqual(got, [{ from: S, to: E, amount: 5n, tx: "0x01" }]);
  assert.equal(asked.length, 2, "two spans");
  assert.ok(asked.every((q) => q.address.toLowerCase() === USDC_ADDRESS.toLowerCase()));
  assert.deepEqual([asked[0]!.fromBlock, asked[0]!.toBlock, asked[1]!.fromBlock, asked[1]!.toBlock], [100n, 99n + LOG_SPAN, 100n + LOG_SPAN, 110n + LOG_SPAN]);
});

test("transfers: a round too long to scan is an error, not an empty answer", async () => {
  const client = { getLogs: async () => [] } as unknown as PublicClient;
  await assert.rejects(usdcTransfersWith(client, [S], [E], 0n, LOG_SPAN * (MAX_TRANSFER_QUERIES + 1n)), /too long/);
});

const enc = (prompts: string[]) => new TextEncoder().encode(JSON.stringify({ format: "sealed-questions-v1", questions: prompts.map((prompt) => ({ prompt })) }));
const sealed = (bytes: Uint8Array, id: string, n: number): SectionView =>
  ({ questionsBlobId: id, questionsHash: contentHash(bytes), questionCount: n, isSealed: true, keySeal: `0x${"11".repeat(32)}` }) as unknown as SectionView;

test("earlier questions: reads each earlier round's sealed sections as of the bundle's block, checking each file's hash", async () => {
  const good = enc(["What is 2+2?"]);
  const reads: [bigint, bigint][] = [];
  const reader = {
    getSections: async (id: bigint, at: bigint) => {
      reads.push([id, at]);
      if (id === 1n) return [sealed(good, "good", 1)];
      if (id === 2n) return [sealed(good, "tampered", 1), { isSealed: false, questionsBlobId: "", questionCount: 1 } as unknown as SectionView];
      return [sealed(good, "gone", 1)];
    },
  } as unknown as ChainReader;
  const files: Record<string, Uint8Array> = { good, tampered: enc(["changed"]) };
  const r = await earlierQuestionsWith(reader, { roundId: "4", asOfBlock: 900 }, async (id) =>
    files[id] ? { kind: "ok", bytes: files[id]! } : { kind: "unavailable", why: "503" });
  assert.deepEqual(reads, [[1n, 900n], [2n, 900n], [3n, 900n]]);
  assert.deepEqual(r.rounds, [{ roundId: 1, prompts: ["What is 2+2?"] }]);
  assert.equal(r.unread, 2, "a hash mismatch and an unavailable file both count as unread; an unsealed section doesn't");
  assert.equal(r.from, 1);
});

test("earlier questions: round 1 has none, and only the most recent 50 rounds are read", async () => {
  const reader = { getSections: async () => [] } as unknown as ChainReader;
  const none = async () => ({ kind: "missing" as const });
  assert.deepEqual(await earlierQuestionsWith(reader, { roundId: "1", asOfBlock: 5 }, none), { rounds: [], unread: 0, from: 1 });
  assert.equal((await earlierQuestionsWith(reader, { roundId: "120", asOfBlock: 5 }, none)).from, 70);
});

test("the live verifier (CLI and site) is wired to both readers", async () => {
  const asked: string[] = [];
  const client = {
    chain: { id: 5042 },
    getLogs: async (q: { address: string }) => (asked.push(`logs ${q.address.toLowerCase()}`), []),
    readContract: async (q: { functionName: string }) => (asked.push(q.functionName), []),
  } as unknown as PublicClient;
  const pin = { address: X, deployBlock: 0, codeHash: `0x${"00".repeat(32)}` } as Pin;
  const d = verifyDepsWith(client, pin, async () => ({ kind: "missing" }));
  assert.deepEqual(await d.usdcTransfers!([S], [E], 1, 2), []);
  assert.deepEqual(await d.earlierQuestions!({ contract: X, roundId: "2", asOfBlock: 9 } as never), { rounds: [], unread: 0, from: 1 });
  assert.deepEqual(asked, [`logs ${USDC_ADDRESS.toLowerCase()}`, "getSections"]);
});

test("earlier questions: after 3 unavailable files in a row the rest aren't fetched, and count as unread", async () => {
  const bytes = enc(["q"]);
  const reader = { getSections: async () => [sealed(bytes, "x", 1)] } as unknown as ChainReader;
  let fetches = 0;
  const r = await earlierQuestionsWith(reader, { roundId: "11", asOfBlock: 1 }, async () => (fetches++, { kind: "unavailable", why: "hung" }));
  assert.equal(fetches, 3);
  assert.equal(r.unread, 10);
});

test("earlier questions: a file over the size cap is unread, never parsed", async () => {
  const big = new Uint8Array(EARLIER_FILE_CAP + 1);
  const reader = { getSections: async () => [sealed(big, "big", 1)] } as unknown as ChainReader;
  const r = await earlierQuestionsWith(reader, { roundId: "2", asOfBlock: 1 }, async () => ({ kind: "ok", bytes: big }));
  assert.equal(r.unread, 1);
});
