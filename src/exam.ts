// Exam content: what a setter writes, and the three things made from it.
//   questions  public from sealing (no answers)
//   key        sealed as a hash, opened on-chain after entries close
//   reasons    hash sealed up front, published when the key is opened
// Also the entrant's transcript. Pure: no network, no files.

import { isCanonical, keyProblem, KIND_EXACT, KIND_NUMERIC, parseNumber, formatNumber, type KeyItem } from "./core.js";

export interface AuthoredQuestion {
  prompt: string;
  type: "exact" | "numeric";
  /** exact: options shown to the entrant, if it is multiple choice. */
  choices?: string[];
  /** exact: 1 to 4 accepted answers, already in canonical form. */
  accept?: string[];
  /** numeric: the unit shown to the entrant. */
  unit?: string;
  /** numeric: the correct value and how far off an answer may be, as decimal strings. */
  value?: string;
  tolerance?: string;
  /** Why the answer is right. Published with the key. */
  why: string;
  source?: string;
}

export interface AuthoredSection {
  title: string;
  questions: AuthoredQuestion[];
}

export interface PublicQuestion {
  prompt: string;
  type: "exact" | "numeric";
  choices?: string[];
  unit?: string;
}

export interface PublicSection {
  format: "sealed-questions-v1";
  title: string;
  questions: PublicQuestion[];
}

export interface TranscriptItem {
  prompt: string;
  rawOutput: string;
  /** Why the answer is what it is when the model gave none, e.g. a safety block. */
  note?: string;
  canonical: string;
}

/** The exact bytes that get hashed and stored. One encoding everywhere, so a hash always means the same file. */
export function encodeJson(value: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(value, null, 2) + "\n");
}

export function decodeJson<T>(bytes: Uint8Array): T {
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes)) as T;
}

/** Turn an authored section into its public questions, its key and its reasons. Throws on anything unsealable. */
export function buildSection(a: AuthoredSection): { questions: Uint8Array; reasons: Uint8Array; key: KeyItem[] } {
  if (!a.title?.trim()) throw new Error("the section needs a title");
  if (!Array.isArray(a.questions) || a.questions.length === 0) throw new Error("the section needs questions");
  const key: KeyItem[] = [];
  const pub: PublicQuestion[] = [];
  const reasons: { answer: string; why: string; source?: string }[] = [];
  a.questions.forEach((q, i) => {
    const at = `question ${i + 1}`;
    if (!q.prompt?.trim()) throw new Error(`${at}: no prompt`);
    if (!q.why?.trim()) throw new Error(`${at}: no reason given ("why")`);
    if (q.type === "exact") {
      const accept = q.accept ?? [];
      for (const s of accept) if (!isCanonical(s) || s === "") throw new Error(`${at}: accepted answer ${JSON.stringify(s)} is not in canonical form`);
      key.push({ kind: KIND_EXACT, accept, value: 0n, tolerance: 0n });
      pub.push({ prompt: q.prompt, type: "exact", ...(q.choices ? { choices: q.choices } : {}) });
      reasons.push({ answer: accept.join(" | "), why: q.why, ...(q.source ? { source: q.source } : {}) });
    } else if (q.type === "numeric") {
      const value = parseNumber(q.value ?? "");
      const tolerance = parseNumber(q.tolerance ?? "0");
      if (value === null) throw new Error(`${at}: value ${JSON.stringify(q.value)} is not a number the contract can read`);
      if (tolerance === null || tolerance < 0n) throw new Error(`${at}: bad tolerance ${JSON.stringify(q.tolerance)}`);
      key.push({ kind: KIND_NUMERIC, accept: [], value, tolerance });
      pub.push({ prompt: q.prompt, type: "numeric", ...(q.unit ? { unit: q.unit } : {}) });
      const shown = tolerance === 0n ? formatNumber(value) : `${formatNumber(value)} ± ${formatNumber(tolerance)}`;
      reasons.push({ answer: shown, why: q.why, ...(q.source ? { source: q.source } : {}) });
    } else {
      throw new Error(`${at}: type must be "exact" or "numeric"`);
    }
  });
  const problem = keyProblem(key);
  if (problem) throw new Error(`the key can't be sealed: ${problem}`);
  const questions: PublicSection = { format: "sealed-questions-v1", title: a.title, questions: pub };
  return { questions: encodeJson(questions), reasons: encodeJson({ format: "sealed-reasons-v1", items: reasons }), key };
}

/** Read a questions file fetched from storage. Throws unless it is the expected format and length. */
export function parseQuestions(bytes: Uint8Array, expectedCount: number): PublicSection {
  const s = decodeJson<PublicSection>(bytes);
  if (s?.format !== "sealed-questions-v1" || !Array.isArray(s.questions)) throw new Error("not a sealed-questions-v1 file");
  if (s.questions.length !== expectedCount) throw new Error(`the file has ${s.questions.length} questions; the chain says ${expectedCount}`);
  return s;
}

export function buildTranscript(model: string, items: TranscriptItem[]): Uint8Array {
  return encodeJson({ format: "sealed-transcript-v1", model, items });
}

// Keys hold bigints, which JSON has no type for.
export const keyToJson = (key: KeyItem[]) => key.map((k) => ({ ...k, value: k.value.toString(), tolerance: k.tolerance.toString() }));
export const keyFromJson = (raw: { kind: number; accept: string[]; value: string; tolerance: string }[]): KeyItem[] =>
  raw.map((k) => ({ kind: k.kind, accept: k.accept, value: BigInt(k.value), tolerance: BigInt(k.tolerance) }));
