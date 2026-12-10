// pnpm live:gemini-probe [model ...]
// Measures the Gemini API for docs/API_NOTES.md: which models this key can call, the response shape, how long an
// answer takes, and whether the same question gets the same answer twice. Uses a few requests of quota; moves
// no money. Never prints the key.

import { secretFromEnv } from "../src/chain.js";
import { readAnswer } from "../src/solvers/gemini-ops.js";

const BASE = "https://generativelanguage.googleapis.com/v1beta";
const key = secretFromEnv("GEMINI_API_KEY");
const headers = { "content-type": "application/json", "x-goog-api-key": key };

const list = await fetch(`${BASE}/models?pageSize=200`, { headers, signal: AbortSignal.timeout(30_000) });
const listed = list.ok ? ((await list.json()) as { models?: { name: string; supportedGenerationMethods?: string[] }[] }).models ?? [] : [];
console.log(`GET /models: HTTP ${list.status}, ${listed.length} models`);
const usable = listed.filter((m) => m.supportedGenerationMethods?.includes("generateContent")).map((m) => m.name.replace(/^models\//, ""));
console.log(`can generateContent: ${usable.join(", ") || "(none listed)"}`);

const fromEnv = process.env.GEMINI_MODEL ? [process.env.GEMINI_MODEL] : [];
console.log(`GEMINI_MODEL: ${process.env.GEMINI_MODEL ?? "(not set)"}`);
const wanted = process.argv.slice(2).length ? process.argv.slice(2) : [...fromEnv, "gemini-4-hydrogen", "gemini-3.8-flash", "gemini-3.5-flash-lite", "gemini-2.5-flash-lite"];
const question = "Exam question 1 of 1. Reply with the answer only.\n\nWhat is 17 multiplied by 23?";
for (const model of wanted) {
  const runs: string[] = [];
  for (let i = 0; i < 2; i++) {
    const t = Date.now();
    try {
      const res = await fetch(`${BASE}/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        headers,
        body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: question }] }] }),
        signal: AbortSignal.timeout(120_000),
      });
      const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      const cand = (json?.candidates as { finishReason?: string; content?: { parts?: { thought?: boolean; text?: string }[] } }[] | undefined)?.[0];
      const parts = (cand?.content?.parts ?? []).map((p) => (p.thought ? "thought" : "text")).join("+") || "-";
      const err = (json?.error as { message?: string; status?: string } | undefined);
      const a = res.status === 200 ? readAnswer(json) : null;
      runs.push(`HTTP ${res.status} ${Date.now() - t} ms finish=${cand?.finishReason ?? "-"} parts=${parts} ` +
        (a ? ("text" in a ? `answer=${JSON.stringify(a.text.trim())}` : ("declined" in a ? `declined=${a.declined}` : `odd=${a.odd}`)) : `error=${err?.status ?? ""} ${(err?.message ?? "").slice(0, 120)}`));
    } catch (e) {
      runs.push(`threw ${(e as Error).name}: ${(e as Error).message.slice(0, 120)}`);
    }
  }
  console.log(`\n${model}\n  ${runs.join("\n  ")}`);
}
