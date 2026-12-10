// What the deploy script should do, decided from the journal and whether a pin exists.
// The contract is immutable and the pin is what the verifier trusts, so a second deployment must never happen
// by accident. Pure, so each branch is tested.

import type { JournalRecord } from "./journal.js";

export type DeployPlan =
  | { kind: "refuse-pinned" }
  | { kind: "refuse-open"; record: JournalRecord }
  | { kind: "refuse-incomplete"; record: JournalRecord }
  | { kind: "pin"; address: string; hash: string; blockNumber: number; record: JournalRecord }
  | { kind: "deploy" };

/** `action` is the journal action this contract's deployments are recorded under ("deploy" for SealedExam,
 *  "deploy-private" for PrivateExam), so one contract's deployment is never mistaken for another's. */
export function planDeploy(journal: JournalRecord[], pinExists: boolean, action = "deploy"): DeployPlan {
  if (pinExists) return { kind: "refuse-pinned" };
  const earlier = journal.filter((r) => r.action === action && r.status !== "FAILED");
  const open = earlier.find((r) => r.status !== "CONFIRMED");
  if (open) return { kind: "refuse-open", record: open };
  const done = earlier.at(-1);
  if (!done) return { kind: "deploy" };
  if (!done.contractAddress || !done.hash || done.blockNumber === undefined) return { kind: "refuse-incomplete", record: done };
  return { kind: "pin", address: done.contractAddress, hash: done.hash, blockNumber: done.blockNumber, record: done };
}
