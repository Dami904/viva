import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyBlobResponse } from "../src/blob.js";
import { contentHash, KIND_EXACT, KIND_NUMERIC } from "../src/core.js";
import { buildSection, buildTranscript, decodeJson, keyFromJson, keyToJson, parseQuestions, type AuthoredSection } from "../src/exam.js";
import { phaseOf, type RoundTimes } from "../src/phase.js";

const authored: AuthoredSection = {
  title: "Demo",
  questions: [
    { prompt: "Capital of France?", type: "exact", choices: ["a) Rome", "b) Paris"], accept: ["b", "paris"], why: "It is Paris.", source: "atlas p.1" },
    { prompt: "Days in a leap year?", type: "numeric", unit: "days", value: "366", tolerance: "0.5", why: "365 + 1." },
  ],
};

test("a section splits into questions, key and reasons, and the questions carry no answers", () => {
  const s = buildSection(authored);
  assert.deepEqual(s.key, [
    { kind: KIND_EXACT, accept: ["b", "paris"], value: 0n, tolerance: 0n },
    { kind: KIND_NUMERIC, accept: [], value: 366_000_000_000n, tolerance: 500_000_000n },
  ]);
  const q = new TextDecoder().decode(s.questions);
  for (const leak of ["accept", "366", "why", "It is Paris", "tolerance", "atlas"]) assert.equal(q.includes(leak), false, `questions leak "${leak}"`);
  const pub = parseQuestions(s.questions, 2);
  assert.equal(pub.questions[1]!.unit, "days");
  const reasons = decodeJson<{ items: { answer: string }[] }>(s.reasons);
  assert.deepEqual(reasons.items.map((i) => i.answer), ["b | paris", "366 ± 0.5"]);
});

test("the same content always gives the same bytes, so a hash always means the same file", () => {
  assert.equal(contentHash(buildSection(authored).questions), contentHash(buildSection(structuredClone(authored)).questions));
  assert.equal(contentHash(buildTranscript("m", [])), contentHash(buildTranscript("m", [])));
});

test("unsealable sections are refused before anything is sealed", () => {
  const bad = (q: Partial<AuthoredSection["questions"][0]>) => () => buildSection({ title: "t", questions: [{ ...authored.questions[0]!, ...q }] });
  assert.throws(bad({ accept: ["Paris"] }), /canonical/);
  assert.throws(bad({ accept: [] }), /1 to 4/);
  assert.throws(bad({ why: " " }), /reason/);
  assert.throws(bad({ type: "numeric", value: "1e5" }), /not a number/);
  assert.throws(bad({ type: "numeric", value: "5", tolerance: "-1" }), /tolerance/);
  assert.throws(() => buildSection({ title: "", questions: authored.questions }), /title/);
  assert.throws(() => buildSection({ title: "t", questions: [] }), /questions/);
});

test("a questions file of the wrong format or length is refused", () => {
  const s = buildSection(authored);
  assert.throws(() => parseQuestions(s.questions, 3), /chain says 3/);
  assert.throws(() => parseQuestions(s.reasons, 2), /not a sealed-questions-v1/);
});

test("a key survives being saved and loaded", () => {
  const key = buildSection(authored).key;
  assert.deepEqual(keyFromJson(JSON.parse(JSON.stringify(keyToJson(key)))), key);
});

test("storage: only a positive 'not found' is missing; an outage is unavailable", () => {
  assert.equal(classifyBlobResponse(200, ""), "ok");
  assert.equal(classifyBlobResponse(404, '{"error":{"details":[{"reason":"BLOB_NOT_FOUND"}]}}'), "missing");
  assert.equal(classifyBlobResponse(400, "Invalid URL: Cannot parse `blob_id` ... failed to parse a blob ID"), "invalid");
  for (const [status, body] of [[404, "<html>not found</html>"], [500, ""], [502, "bad gateway"], [503, "BLOB_NOT_FOUND"], [429, ""], [400, "bad request"]] as const) {
    assert.equal(classifyBlobResponse(status, body), "unavailable", `${status} ${body}`);
  }
});

const base: RoundTimes = {
  cancelled: false, finalized: false, sectionCount: 2, revealedSections: 0, entrants: 2, revealed: 0,
  assembleDeadline: 100n, commitDeadline: 0n, keyDeadline: 0n, revealDeadline: 0n,
};
const opened = { ...base, commitDeadline: 200n, keyDeadline: 300n, revealDeadline: 400n };

test("phases follow the contract's clock rules", () => {
  assert.equal(phaseOf(base, 50n), "assembling");
  assert.equal(phaseOf(base, 100n), "assembly-expired");
  assert.equal(phaseOf(opened, 199n), "commit");
  assert.equal(phaseOf(opened, 200n), "key-reveal");
  assert.equal(phaseOf({ ...opened, revealedSections: 1 }, 250n), "key-reveal");
  assert.equal(phaseOf({ ...opened, revealedSections: 2 }, 250n), "entry-reveal", "all keys open: entries may open early");
  assert.equal(phaseOf({ ...opened, revealedSections: 1 }, 300n), "entry-reveal");
  assert.equal(phaseOf(opened, 300n), "ready-to-finalize", "no key opened");
  assert.equal(phaseOf({ ...opened, revealedSections: 2, revealed: 2 }, 250n), "ready-to-finalize", "everyone open");
  assert.equal(phaseOf({ ...opened, revealedSections: 2, revealed: 1 }, 400n), "ready-to-finalize");
  assert.equal(phaseOf({ ...opened, cancelled: true }, 0n), "cancelled");
  assert.equal(phaseOf({ ...opened, finalized: true }, 0n), "finalized");
});
