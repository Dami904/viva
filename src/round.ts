// The actions of a round, wired to Arc testnet and Walrus. The rules live in src/round-ops.ts.

import path from "node:path";
import type { Account, Address } from "viem";
import { chainNow, deployment, domain, ensureAllowance, read, send, txUrl, usdcBalance } from "./chain.js";
import type { AuthoredSection } from "./exam.js";
import { sealedHome } from "./journal.js";
import * as ops from "./round-ops.js";
import { fetchVerified, upload } from "./walrus.js";

export type { EntryView, RoundView, SectionView, Solver, Status } from "./round-ops.js";

function deps(): ops.RoundDeps<Account> {
  return {
    domain: domain(),
    home: path.join(sealedHome(), "rounds", deployment().address.toLowerCase()),
    now: chainNow,
    getRound: (id) => read<ops.RoundView>("getRound", [id]),
    getSections: (id) => read<ops.SectionView[]>("getSections", [id]),
    getEntry: (id, who) => read<ops.EntryView>("getEntry", [id, who]),
    claimable: (id, who) => read<bigint>("claimable", [id, who]),
    ensureAllowance,
    send,
    upload: (label, bytes) => upload(label, bytes),
    fetchVerified,
    balance: (who) => usdcBalance(who),
  };
}

export const createRound = (sponsor: Account, p: ops.CreateParams) => ops.createRound(deps(), sponsor, p);
export const sealSection = (setter: Account, roundId: bigint, a: AuthoredSection) => ops.sealSection(deps(), setter, roundId, a);
export const openKey = (setter: Account, roundId: bigint) => ops.openKey(deps(), setter, roundId);
export const fetchQuestions = (roundId: bigint) => ops.fetchQuestions(deps() as ops.RoundDeps<never>, roundId);
export const enter = (entrant: Account, roundId: bigint, solver: ops.Solver) => ops.enter(deps(), entrant, roundId, solver);
export const openEntry = (entrant: Account, roundId: bigint) => ops.openEntry(deps(), entrant, roundId);
export const finalize = (by: Account, roundId: bigint) => ops.finalize(deps(), by, roundId);
export const cancel = (by: Account, roundId: bigint) => ops.cancel(deps(), by, roundId);
export const claim = (who: Account, roundId: bigint) => ops.claim(deps(), who, roundId);
export const claimable = (roundId: bigint, who: Address) => read<bigint>("claimable", [roundId, who]);
export const status = (roundId: bigint) => ops.status(deps() as ops.RoundDeps<never>, roundId);

export { txUrl };
