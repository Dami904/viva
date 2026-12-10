// Which phase a round is in, from its on-chain record and the chain's clock. Mirrors the contract's checks.

export interface RoundTimes {
  cancelled: boolean;
  finalized: boolean;
  sectionCount: number;
  revealedSections: number;
  assembleDeadline: bigint;
  commitDeadline: bigint;
  keyDeadline: bigint;
  revealDeadline: bigint;
  entrants: number;
  revealed: number;
}

export type Phase =
  | "cancelled"
  | "finalized"
  | "assembling" // waiting for every setter to seal
  | "assembly-expired" // not all sealed in time; anyone may cancel
  | "commit" // entrants commit
  | "key-reveal" // setters open keys
  | "entry-reveal" // entrants open answers
  | "ready-to-finalize";

export function phaseOf(r: RoundTimes, now: bigint): Phase {
  if (r.cancelled) return "cancelled";
  if (r.finalized) return "finalized";
  if (r.commitDeadline === 0n) return now < r.assembleDeadline ? "assembling" : "assembly-expired";
  if (now < r.commitDeadline) return "commit";
  const keysClosed = r.revealedSections === r.sectionCount || now >= r.keyDeadline;
  if (!keysClosed) return "key-reveal";
  // With no key opened, or no entrants, or everyone already open, there is nothing left to wait for.
  if (r.revealedSections === 0 || r.entrants === 0 || r.revealed === r.entrants) return "ready-to-finalize";
  return now < r.revealDeadline ? "entry-reveal" : "ready-to-finalize";
}
