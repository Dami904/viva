// Gemini wired to the real API. The rules, and the HTTP call itself, are in ./gemini-ops.ts.

import { secretFromEnv } from "../chain.js";
import type { Solver } from "../round-ops.js";
import { gemini as make, makePost } from "./gemini-ops.js";

export function gemini(model: string): Solver {
  return make(
    {
      // The key is read on the first request, so resuming a saved entry needs no key.
      post: makePost(() => secretFromEnv("GEMINI_API_KEY"), (url, init) => fetch(url, init)),
      sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
    },
    model,
  );
}
