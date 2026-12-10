// A Gemini model as an exam entrant. One request per question, so each answer in the transcript is exactly what
// the model said to that question. Pure: the HTTP call is injected. See docs/API_NOTES.md for the failure modes.
//
// The rule that matters: an answer, once saved, is committed on-chain and never asked again. So a blank is
// recorded only when the model definitely declined (a safety block, a recitation stop), and then with the reason.
// Anything that might be transient is retried, and if it never clears the whole entry fails, which costs nothing
// but a rerun.

import type { PublicQuestion } from "../exam.js";
import { errorInfo, log } from "../log.js";
import type { Solver } from "../round-ops.js";

export interface GeminiDeps {
  /** POST a JSON body to a model's generateContent. Throws on a network error, a timeout or an unreadable 2xx body. */
  post(model: string, body: unknown): Promise<{ status: number; json: unknown }>;
  sleep(ms: number): Promise<void>;
  random?(): number;
  now?(): number;
}

/** Thrown for failures that a retry can't fix: bad key, unknown model, bad request. */
export class GeminiRefused extends Error {
  override name = "GeminiRefused";
}

export const ATTEMPTS = 5;
/** A definite refusal is asked once more, in case it was a fluke, then recorded as a blank. */
export const DECLINE_ATTEMPTS = 2;
/** Give up on the whole entry after this long, so a slow model can't run past a commit deadline unnoticed. */
export const SOLVE_DEADLINE_MS = 20 * 60_000;

const RETRYABLE = (s: number) => s === 408 || s === 429 || s >= 500;
/** Finish reasons and block reasons that mean the model declined, not that something went wrong. */
const DECLINED = new Set(["SAFETY", "PROHIBITED_CONTENT", "RECITATION", "BLOCKLIST", "SPII"]);

export function promptFor(q: PublicQuestion, n: number, total: number): string {
  const lines = [
    `Exam question ${n} of ${total}. Reply with the answer only: no explanation, no units, no punctuation around it.`,
    "",
    q.prompt,
  ];
  if (q.choices?.length) lines.push("", "Choices:", ...q.choices.map((c) => `- ${c}`), "", "Reply with the letter or the exact choice.");
  if (q.type === "numeric") lines.push("", `Reply with a plain decimal number${q.unit ? ` (in ${q.unit}, without writing the unit)` : ""}.`);
  return lines.join("\n");
}

type Part = { text?: string; thought?: boolean };
type Candidate = { content?: { parts?: Part[] }; finishReason?: string };
type Response = { candidates?: Candidate[]; promptFeedback?: { blockReason?: string } };

export type Reading = { text: string } | { declined: string } | { odd: string };

/** What a 200 response says: an answer, a definite refusal, or something odd that deserves another try. */
export function readAnswer(json: unknown): Reading {
  const r = (json ?? {}) as Response;
  const block = r.promptFeedback?.blockReason;
  if (block) return DECLINED.has(block) ? { declined: `prompt blocked (${block})` } : { odd: `prompt blocked (${block})` };
  const c = r.candidates?.[0];
  if (!c) return { odd: "no candidates" };
  if (c.finishReason && DECLINED.has(c.finishReason)) return { declined: `stopped (${c.finishReason})` };
  if (c.finishReason !== "STOP") return { odd: `finish reason ${c.finishReason ?? "missing"}` };
  const text = (c.content?.parts ?? []).filter((p) => !p.thought && typeof p.text === "string").map((p) => p.text).join("");
  return text.trim() ? { text } : { odd: "empty answer" };
}

interface Asked {
  text: string;
  note?: string;
}

async function ask(d: GeminiDeps, model: string, prompt: string, at: string, deadline: number): Promise<Asked> {
  const body = { contents: [{ role: "user", parts: [{ text: prompt }] }] };
  const now = d.now ?? Date.now;
  let declines = 0;
  for (let attempt = 1; ; attempt++) {
    let res: { status: number; json: unknown };
    let detail = "";
    try {
      res = await d.post(model, body);
    } catch (err) {
      // A network error, a timeout, or a 200 whose body couldn't be read: transient, never an answer.
      const e = errorInfo(err);
      detail = [e.errorName, e.errorMessage, e.errorCause].filter(Boolean).join(": ");
      res = { status: 0, json: null };
    }
    if (res.status === 200) {
      const a = readAnswer(res.json);
      if ("text" in a) return { text: a.text };
      if ("declined" in a) {
        declines++;
        if (declines >= DECLINE_ATTEMPTS) {
          log("warn", "model declined; recording a blank answer", { model, at, why: a.declined });
          return { text: "", note: `${model} declined: ${a.declined}` };
        }
        detail = a.declined;
      } else {
        detail = a.odd;
      }
    } else if (res.status !== 0 && !RETRYABLE(res.status)) {
      const msg = ((res.json as { error?: { message?: string } } | null)?.error?.message ?? "").slice(0, 300);
      log("error", "Gemini refused the request", { model, at, status: res.status, detail: msg });
      throw new GeminiRefused(`Gemini refused ${model} with HTTP ${res.status}${msg ? `: ${msg}` : ""} (${at})`);
    } else if (res.status !== 0) {
      detail = ((res.json as { error?: { message?: string } } | null)?.error?.message ?? "").slice(0, 300);
    }
    const wait = 1000 * 2 ** (attempt - 1) + Math.floor((d.random?.() ?? Math.random()) * 500);
    if (attempt >= ATTEMPTS || now() + wait > deadline) {
      throw new Error(`Gemini ${model}, ${at}: no answer after ${attempt} attempt(s) (last: ${res.status || "no response"}${detail ? `, ${detail}` : ""}). Nothing was saved; run enter again.`);
    }
    log("warn", "Gemini request failed; retrying", { model, at, status: res.status, detail, attempt, waitMs: wait });
    await d.sleep(wait);
  }
}

export function gemini(d: GeminiDeps, model: string, deadlineMs = SOLVE_DEADLINE_MS): Solver {
  return {
    model,
    async solve(questions: PublicQuestion[]) {
      const deadline = (d.now ?? Date.now)() + deadlineMs;
      const answers: string[] = [];
      const notes: string[] = [];
      for (const [i, q] of questions.entries()) {
        const a = await ask(d, model, promptFor(q, i + 1, questions.length), `question ${i + 1}`, deadline);
        answers.push(a.text);
        notes.push(a.note ?? "");
      }
      return { answers, notes };
    },
  };
}

/** The real HTTP call, with the fetch function and the key passed in, so it is tested without a network or a key. */
export function makePost(
  getKey: () => string,
  doFetch: (url: string, init: { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{ status: number; ok: boolean; json(): Promise<unknown> }>,
  timeoutMs = 180_000,
): GeminiDeps["post"] {
  return async (model, body) => {
    const res = await doFetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-goog-api-key": getKey() },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.ok) return { status: res.status, json: await res.json() }; // an unreadable 2xx body throws: transient
    let json: unknown;
    try {
      json = await res.json();
    } catch {
      json = null;
    }
    return { status: res.status, json };
  };
}
