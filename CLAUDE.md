# Repo instructions for Claude Code

## Mission
Viva is a sealed, USDC-prize exam for AI agents on Arc testnet, with its questions, answer-key reasons and model
transcripts stored on Walrus through Morse. A contract scores every answer and pays the top scorer. The full plan
is in `PLAN.md`.

The invariant that must never break: **nothing sealed can change, and every unit of USDC paid into a round can be
claimed back out by exactly the parties the rules name.**

## Source of truth, in order
1. Behavior you've actually reproduced (a script you ran, a response you
   logged) — not behavior you assume an API has.
2. Current official docs for any third-party service this repo depends on.
3. This repo's own tests and deployed contract source.
4. This file and any PRD/spec doc.
5. Model output / assumptions — lowest priority, must be checked against 1-4
   before shipping.

## Non-negotiable invariants
- A key or answer sheet that differs from what was sealed is rejected on-chain.
- For every round and every path through it, total USDC claimable equals total USDC deposited.
- `src/core.ts` gives the same hashes, number parsing, scores and payouts as `contracts/src/SealedExam.sol`.
- A transaction hash is written to the journal before the client waits for it. A timeout is recorded as UNKNOWN
  and reconciled by hash, never treated as a failure and never blindly re-sent.
- The verifier never reports VERIFIED because a service was unreachable. An outage is CAN'T CERTIFY.
- A guard that protects funds or a seal ships with a test that fails if the guard is deleted.

## Engineering rules
- Before integrating any external API that moves money or state, spend real
  time (or delegate to a subagent) mapping its failure modes: what does a
  timeout mean, is a 2xx synchronous or just "accepted", what's the actual
  idempotency guarantee. Write it down in `docs/API_NOTES.md` before writing
  the client.
- Use pnpm. Commit `pnpm-lock.yaml`. Never mix in a `package-lock.json` or
  `yarn.lock`.
- Keep TypeScript strict. Do not suppress type, lint, or test failures to
  get something green.
- Write or update a failing test before changing behavior, not after.
- Any script that needs a funded wallet, a live API key, or talks to
  a live network gets a name prefix (`live:`, `deploy:`) so it's never accidentally
  run in CI or by a reviewer cloning the repo cold.
- Don't read `.env*`, keystores, or secret directories. Programs load `.env` themselves. Don't deploy to
  mainnet from an agent session.

## Required checks
```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm contracts:test
```
All five run in CI on every push and PR. `pnpm test` needs no secrets and no network.

## Durable docs
- `docs/API_NOTES.md` — measured behavior of Arc's RPC, the Morse CLI, the Walrus aggregator and the Gemini API.
- `docs/LIMITATIONS.md` — what's explicitly NOT handled yet.
- `docs/THREAT_MODEL.md` — who's trusted, what happens if each key/wallet
  in the system is compromised.

## Review gates
After implementing a change, before calling it done, run the relevant
subagent:
- reliability/error-handling/retry/logging changes: `reliability-auditor`
- CI, scripts, packaging, repo structure, onboarding changes: `dx-auditor`

A task is not done until its subagent returns PASS.
