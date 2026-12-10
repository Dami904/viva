// A solver with fixed answers, for tests, demos and offline runs. The model name is what it says it is.

import type { Solver } from "../round.js";

export function scripted(model: string, answers: string[]): Solver {
  return {
    model,
    solve: async (questions) => {
      if (answers.length !== questions.length) throw new Error(`scripted answers: ${answers.length} given, ${questions.length} questions`);
      return answers;
    },
  };
}
