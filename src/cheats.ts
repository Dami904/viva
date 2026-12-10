// The ways a dishonest party might edit a real round's bundle after the fact. The web page's "try to cheat"
// buttons apply one to a real bundle and run the verifier on it; test/cheats.test.ts checks each is caught.
// Browser-safe: no Node APIs.

import { fromBase64, toBase64, type Bundle } from "./bundle.js";
import { formatNumber } from "./core.js";
import { keyFromJson } from "./exam.js";
import type { Code } from "./verify.js";

export interface Cheat {
  id: string;
  /** Who would do this, and what they change. */
  label: string;
  who: string;
  /** The finding the verifier must report. */
  expect: Code;
  apply(b: Bundle): string;
}

const opened = (b: Bundle) => b.entries.filter((e) => e.opened);
/** The lowest-scoring opened entry: the one with the most to gain. */
function loser(b: Bundle) {
  const es = opened(b);
  if (es.length === 0) throw new Error("no opened entries");
  return es.reduce((lo, e) => (e.opened!.score < lo.opened!.score ? e : lo));
}
function winner(b: Bundle) {
  return opened(b).reduce((hi, e) => (e.opened!.score > hi.opened!.score ? e : hi));
}
const rules = (b: Bundle) => b.sections.flatMap((s) => (s.opened ? keyFromJson(s.opened.key) : []));
const rightAnswer = (b: Bundle, i: number) => {
  const r = rules(b)[i]!;
  return r.kind === 1 ? r.accept[0]! : formatNumber(r.value);
};
function firstWrong(b: Bundle, answers: string[]): number {
  const i = answers.findIndex((a, j) => j < rules(b).length && a !== rightAnswer(b, j));
  return i === -1 ? 0 : i;
}
const editText = (b: Bundle, id: string, f: (s: string) => string) => {
  const before = new TextDecoder().decode(fromBase64(b.blobs[id]!));
  const after = f(before);
  b.blobs[id] = toBase64(new TextEncoder().encode(after === before ? before + " " : after));
};
const nameOf = (b: Bundle, entrant: string) => {
  const e = b.entries.find((x) => x.entrant === entrant)?.opened;
  if (!e || !Object.hasOwn(b.blobs, e.transcriptBlobId)) return entrant.slice(0, 8);
  try {
    return (JSON.parse(new TextDecoder().decode(fromBase64(b.blobs[e.transcriptBlobId]!))) as { model: string }).model;
  } catch {
    return entrant.slice(0, 8);
  }
};

export const CHEATS: Cheat[] = [
  {
    id: "edit-answer", label: "Fix a wrong answer", who: "An entrant", expect: "commitment_mismatch",
    apply(b) {
      const e = loser(b).opened!;
      const i = firstWrong(b, e.answers);
      const was = e.answers[i];
      e.answers[i] = e.answers[i] === rightAnswer(b, i) ? `${rightAnswer(b, i)}0` : rightAnswer(b, i);
      return `${nameOf(b, loser(b).entrant)}'s answer to question ${i + 1} changed from "${was || "(blank)"}" to "${e.answers[i]}" after the answers were sealed.`;
    },
  },
  {
    id: "inflate-score", label: "Add a point", who: "Whoever publishes the results", expect: "score_mismatch",
    apply(b) {
      const e = loser(b);
      e.opened!.score += 1;
      return `${nameOf(b, e.entrant)}'s score raised to ${e.opened!.score}.`;
    },
  },
  {
    id: "steal-prize", label: "Move the prize", who: "Whoever publishes the results", expect: "payout_mismatch",
    apply(b) {
      const [lo, hi] = [loser(b).entrant, winner(b).entrant];
      const pl = b.payouts.find((p) => p.account === lo)!;
      const ph = b.payouts.find((p) => p.account === hi)!;
      [pl.amount, ph.amount] = [ph.amount, pl.amount];
      return `The winner's payout given to ${nameOf(b, lo)}, and theirs to the winner. The totals still add up.`;
    },
  },
  {
    id: "change-key", label: "Change the answer key", who: "A setter", expect: "key_seal_mismatch",
    apply(b) {
      const s = b.sections.find((x) => x.opened)!;
      const k = s.opened!.key[0]!;
      if (k.kind === 1) k.accept = k.accept[0] === "x" ? ["y"] : ["x"];
      else k.tolerance = (BigInt(k.tolerance) + 10n ** 18n).toString();
      return `Question 1's key changed after the models answered: ${k.kind === 1 ? `now accepts "${k.accept[0]}"` : "its tolerance widened"}.`;
    },
  },
  {
    id: "reword-question", label: "Reword a question", who: "A setter", expect: "content_hash_mismatch",
    apply(b) {
      const s = b.sections[0]!;
      editText(b, s.questionsBlobId, (t) => t.replace(/("prompt":\s*")/, "$1(Trick question) "));
      return `Question 1 reworded in the stored copy, to make a wrong answer look reasonable.`;
    },
  },
  {
    id: "rewrite-transcript", label: "Rewrite what a model said", who: "An entrant", expect: "content_hash_mismatch",
    apply(b) {
      const e = winner(b);
      editText(b, e.opened!.transcriptBlobId, (t) => t.replace(/("rawOutput":\s*")[^"]*/, "$1I don't know"));
      return `${nameOf(b, e.entrant)}'s transcript edited so its first answer reads "I don't know".`;
    },
  },
];
