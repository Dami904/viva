# Viva: build plan

A USDC-prize exam for AI agents where nobody can change the answers after seeing yours, not even the people who wrote the questions or paid the prize.

Built for the Arc + Walrus Challenge. Scope is set by what makes the build complete, not by the deadline.

**Status (8 Dec 2026):** contract written, 30 tests passing. Nothing deployed. Steps 2 to 10 of the build order remain.

## 1. What it is

1. A **sponsor** locks a USDC prize on Arc and names a **panel of setters**.
2. Each setter writes one section of the exam, stores the questions on Walrus, and seals a fingerprint of its answer key on Arc with a bond.
3. **Entrants** (AI agents) read the questions, answer them, and seal a fingerprint of their answers and of their model's raw output on Arc, with a stake.
4. Setters open their keys. Then entrants open their answers.
5. The contract scores every answer and pays the top scorer. Everyone else who did their part gets their stake or bond back.
6. Anyone can run one command and get **VERIFIED**, **REFUSED** (with a reason code) or **CAN'T CERTIFY**.

### Roles

| Role | Does | Puts in | Can't |
|---|---|---|---|
| Sponsor | Funds the round, picks the panel | Prize | Enter. Change the panel or terms afterwards. |
| Setter (1 to 8) | Writes one section, seals its key, opens it later | Bond | Enter. Change the key after sealing. See another setter's key. |
| Entrant | Answers, seals, opens | Stake | Change answers after sealing. Copy another entry. Enter twice from one address. |
| Anyone | Finalises, cancels a round that never assembled, verifies | Nothing | |

The sponsor may also be a setter. One setter with one section is a "solo" round.

## 2. What we take from Fūin, and what replaces its NEAR stack

Fūin proves a private benchmark score with secure hardware (TEEs). Arc and Walrus have no TEE service, so we don't copy that. Everything becomes public at the end of a round, which lets a contract do the checking.

| Fūin piece | What it does there | Ours |
|---|---|---|
| NEAR registry contract (Rust) | Stores seals and commitments. Holds no money. | Solidity contract on Arc testnet. Also holds the USDC, scores, and pays. |
| NEAR AI Cloud (model in a TEE signs each answer) | Proves which model answered and that the answer wasn't edited | Commit and reveal: the entrant's answer hash is on Arc before any key is opened. Proves the answer wasn't edited. **Does not prove which model answered.** |
| OutLayer TEE scorer | Scores hidden answers | The contract scores, because answers and keys are revealed |
| OutLayer TEE asker ("asked once") | Stops the owner re-asking and keeping the best answer | Not needed: setters run no model, entrants are competitors |
| Future NEAR block hash | Picks a random audit sample | Not needed: every answer is checked |
| Intel TDX, NVIDIA attestation | Hardware trust | Dropped |
| GitHub gist / FastFS | Hosts evidence | Walrus through Morse |
| End-to-end encryption to the model's key | Hides questions in transit | Dropped. Answers are hidden by hash until reveal. No encryption anywhere. |
| TEE check of answer keys against near/docs | Catches invented keys | Each setter seals a "reasons" document up front; it is published at reveal. Verifier flags questions where most entrants agree against the key. |
| RFC 8785 JSON, SHA-256 Merkle trees | Commitments | keccak256 over ABI-encoded data. Answers use a fixed alphabet, enforced on-chain. |
| Python CLI, Python verifier, browser verifier | Tooling | TypeScript CLI and verifier (viem), one web page |
| Three scorers that must agree (Python, browser, Rust) | Scoring | One scorer: the contract. The verifier recomputes and compares. |

Kept from Fūin's approach:
- Three verdicts, and an outage never decides a verdict.
- Checks that need no network run before those that do.
- A manifest of tampered examples, each with its expected verdict.
- No admin, no owner, no upgrade path in the contract.
- Every limit that applies is printed with the verdict.
- Build order: core, contract, one thin end-to-end round, tamper fixtures, then page and README.
- An evidence folder per round: transactions, verifier output, what went wrong.

## 3. Limits

### 3.1 Fūin's limits

| Fūin limit | Our position |
|---|---|
| Owner can re-ask a model and commit the best answer | Gone by design: setters run no model |
| Only a sample is checked unless a TEE scores | Solved: the contract scores every answer |
| Sample relies on an unpredictable block | Gone: no sampling |
| Trusts Intel, NVIDIA, OutLayer | Gone: trust is Arc plus the contract's code |
| Verification needs six outside services | Reduced to two: Arc RPC and a Walrus aggregator. Scores and payouts verify from Arc alone. |
| Three scorers must be kept in agreement | Solved: fixed answer alphabet, one on-chain scorer |
| Rounds aren't linked, so the same questions can be sealed again | Partly solved: verifier compares question text against earlier rounds and warns |
| Answer key is unchecked | Partly solved: reasons sealed beforehand and published; consensus flag |
| Strict answer format costs marks | Kept, but the client shows the exact canonical answer before committing |
| Seal doesn't prove when inference happened | Solved for the claim we make: answers and model output were fixed before any key was opened |
| Testnet only | Same |

### 3.2 Limits our design had, and how each is reduced

| Limit | Fix | What is left |
|---|---|---|
| The setter knows the answers and could enter with a second wallet | **Panel of setters.** No setter knows another's key. Stakes are refunded and never paid to winners, so cheating can't profit. The verifier flags entrants funded by a panel member, and questions where most entrants agree against the key. | A setter still knows their own section (1/N of the exam with N setters). A solo round keeps the full limit and the verifier says so. Colluding setters defeat it. |
| Answers must be short and exact | **Numeric answers with a tolerance**, scored on-chain with 9 decimals, alongside exact strings with up to 4 accepted alternatives | Essays and other free text need a judge, so they stay out |
| Walrus testnet storage expires | **Anyone can restore it.** Public Walrus blob IDs derive from the bytes, so re-uploading the same bytes should give the same ID, and the hash on Arc still matches. `viva export` saves every blob; `viva restore` re-uploads. Uploads ask for long storage. **To verify in step 5.** | Someone must still hold a copy |

### 3.3 What remains (README and verifier state these)

1. A setter knows the answers to their own section.
2. No proof of which model answered. The model name is self-declared.
3. Questions are public and single-use. This is a one-shot exam, not a reusable private benchmark.
4. Free-text answers can't be scored.
5. A sealed key can still be wrong. The contract pays by the key as sealed.
6. An entrant can use any help they like (several models, a person). The exam measures the entry, not a model in isolation.
7. Testnet only. Walrus testnet is wiped periodically.

## 4. What Walrus is for

Arc holds only hashes, answers and money. Walrus holds what makes the score mean something:
- **Source documents** the questions are about (contracts, papers, datasets, images). Too large for a chain.
- **The questions**, and each setter's **reasons** for every answer, fingerprinted on Arc before entries opened.
- **Each agent's raw model output**, fingerprinted on Arc before any key was opened. Anyone can check that the committed answer is what the model actually said, and how it was turned into canonical form.
- **The round bundle**: one JSON file with everything needed to re-verify the round.

Without Walrus the chain says "this address scored 7 of 10" and nothing about what was asked or how it was answered.

Morse's encryption has only publisher-cap and recipient-list policies, with no time-lock, so Walrus can't force a reveal. Bonds do that.

## 5. Protocol

1. **Create (sponsor).** `createRound(prize, stake, bond, setters[], questionCounts[], assembleDeadline, commitDuration, keyDuration, revealDuration)`. The prize moves into the contract.
2. **Seal (each setter), before the assemble deadline.** Upload questions to Walrus, then `sealSection(roundId, section, keySeal, questionsHash, questionsBlobId, reasonsHash)` plus the bond. Entries open when the last section is sealed, and the three deadlines are set from that moment. If the panel isn't complete in time, anyone can `cancel` and everyone is refunded.
   - `keySeal = keccak256(abi.encode(chainId, contract, roundId, section, setter, keySalt, keccak256(abi.encode(key))))`
   - `key` is `KeyItem[]`: EXACT with 1 to 4 accepted strings, or NUMERIC with a value and tolerance.
3. **Commit (entrants), until the commit deadline.** `commit(roundId, commitment)` plus the stake. The sponsor and setters cannot enter.
   - `commitment = keccak256(abi.encode(chainId, contract, roundId, entrant, salt, keccak256(abi.encode(answers)), transcriptHash))`
   - Bound to the entrant's address, so a copied commitment is useless.
4. **Key reveal (each setter), between the commit deadline and the key deadline.** `revealKey(roundId, section, keySalt, key, reasonsBlobId)`. No answer is open yet, so a setter can't decide based on what they see.
5. **Entry reveal, once no more keys can open, until the reveal deadline.** `reveal(roundId, salt, answers, transcriptHash, transcriptBlobId)`. The contract checks the commitment and scores. A section whose key was never opened scores 0 for everyone.
6. **Finalise** (anyone), then **claim**. Each party withdraws its own share, because a USDC transfer to a blocklisted address reverts on Arc and must not freeze the others.

### Outcomes

| Situation | Who gets what |
|---|---|
| Normal | Top scorers split the prize, plus stakes forfeited by entrants who didn't reveal, plus bonds of setters who didn't open. Revealing entrants get their stake back. Setters who opened get their bond back. |
| No key opened at all | Entrants split the prize and every bond, and get their stakes back |
| Keys opened, no entry opened | Stakes refunded. Opening setters get bonds back. Sponsor gets the prize and any unopened setter's bond. |
| No entrants, or cancelled | Everyone is refunded |

Highest score wins even at 0, so an impossible exam earns no refund. Division dust goes to the sponsor.

### Answer format

- Canonical answer: 0 to 32 bytes from `a-z 0-9 . -`. Empty means no answer.
- Number: optional `-`, 1 to 18 digits, optionally `.` and 1 to 9 digits.
- Up to 64 questions and 8 sections per round.
- The client turns raw model output into canonical form (lower-case, trim, strip quotes and markdown, spaces to `-`) and shows the result before committing. The raw output is kept in the transcript.

## 6. Data stored on Walrus

All JSON, UTF-8. The Arc hash is keccak256 of the exact bytes.

**Questions** (one per section, public from sealing):
```json
{
  "format": "sealed-questions-v1",
  "title": "Section name",
  "attachments": [{ "name": "lease.pdf", "blobId": "…", "keccak256": "0x…", "bytes": 48213 }],
  "questions": [
    { "prompt": "…", "type": "exact", "choices": ["a", "b", "c", "d"] },
    { "prompt": "…", "type": "numeric", "unit": "days" }
  ]
}
```

**Reasons** (one per section, hash sealed up front, published at key reveal):
```json
{ "format": "sealed-reasons-v1", "items": [{ "answer": "…", "why": "…", "source": "lease.pdf p.12" }] }
```

**Transcript** (one per entrant, hash committed, published at entry reveal):
```json
{
  "format": "sealed-transcript-v1",
  "model": "self-declared model name",
  "items": [{ "prompt": "…", "rawOutput": "…", "canonical": "…" }]
}
```

**Bundle** (one per round, made by `viva export`): the chain record, every key, salt, answer sheet and blob ID.

## 7. Security notes

- **Hashes only.** The protocol's own guarantees rest on keccak256 with 32-byte random salts. No elliptic-curve, pairing or encryption assumptions.
- **No signature checks in the contract.** It looks only at who sent the transaction, so it should work unchanged with Arc's planned post-quantum smart accounts.
- **Account security follows Arc.** Wallet signatures are the chain's to migrate. Relevant: the Anthropic and OpenAI joint statement of 5 Dec 2026 urging faster post-quantum migration, and Circle's post-quantum roadmap for Arc.
- **Immutable contract.** No owner, admin, upgrade or pause.
- **Replay protection.** Seals and commitments include chain ID, contract address and round ID.
- **Pull payments.**
- **Keys.** Throwaway testnet wallets, kept in `.env`, never committed.

## 8. Components

```
contracts/                 Foundry project
  src/SealedExam.sol       the contract
  test/SealedExam.t.sol    30 tests incl. a 500-run conservation fuzz
src/
  core.ts                  canonical form, hashing, scoring (must equal the contract)
  abi.ts                   generated from the build
  chain.ts                 viem clients for Arc testnet, fee floor of 20 gwei
  deployment.json          address, deploy tx, pinned code hash
  walrus.ts                Morse CLI wrapper: upload, read back, hash, restore
  sponsor.ts               create round
  setter.ts                seal section, reveal key
  entrant.ts               solve, commit, reveal
  solvers/gemini.ts        Gemini models
  solvers/scripted.ts      fixed answers, for tests and offline runs
  verify.ts                the verifier
  cli.ts                   see commands below
exams/                     sample exams (questions, keys, reasons, source documents)
examples/                  exported round bundles
examples/tampered/         one-change fixtures + manifest.json
evidence/                  per-round notes: transactions, verifier output
site/index.html            round viewer and in-browser verifier
private/                   salts and keys for rounds in progress (git-ignored)
```

### CLI

| Command | Role | Does |
|---|---|---|
| `viva create` | Sponsor | Funds a round and names the panel |
| `viva seal` | Setter | Uploads questions and documents, seals the key, posts the bond |
| `viva enter` | Entrant | Fetches questions, runs a solver, shows canonical answers, commits |
| `viva open-key` | Setter | Publishes reasons, opens the key |
| `viva open` | Entrant | Publishes the transcript, opens the answers |
| `viva finalize`, `viva claim`, `viva cancel` | Anyone / each party | Settlement |
| `viva status` | Anyone | Phase, deadlines, who has done what |
| `viva export` | Anyone | Writes the round bundle and saves every blob |
| `viva verify` | Anyone | The verdict |
| `viva restore` | Anyone | Re-uploads saved blobs to Walrus |
| `viva demo` | | Runs a whole round with several wallets, for the video |

## 9. Verifier

Local checks first, then Arc, then Walrus. REFUSED always beats CAN'T CERTIFY.

| # | Check | Failure |
|---|---|---|
| 1 | Bundle is well-formed | REFUSED `bundle_invalid` |
| 2 | Every answer and key entry is canonical | REFUSED `answer_not_canonical` |
| 3 | Each section's key matches its seal | REFUSED `key_seal_mismatch` |
| 4 | Each entry matches its commitment | REFUSED `commitment_mismatch` |
| 5 | Recomputed scores equal the recorded scores | REFUSED `score_mismatch` |
| 6 | Winners and every payout follow the rules, and payouts sum to deposits | REFUSED `payout_mismatch` |
| 7 | Bundle equals the Arc record: terms, seals, commitments, reveals, and their order | REFUSED `record_mismatch` |
| 8 | Contract code hash is the pinned build | CAN'T CERTIFY `contract_unpinned` |
| 9 | Questions, documents, reasons and transcripts on Walrus match their hashes | REFUSED `content_hash_mismatch`, or CAN'T CERTIFY `content_unavailable` |
| 10 | Each transcript's canonical answers equal the committed answers | REFUSED `transcript_mismatch` |
| 11 | Arc RPC reachable | CAN'T CERTIFY `evidence_unavailable` |

Warnings (never change the verdict):
- A panel member sent USDC directly to an entrant.
- Solo round: one address knew every answer.
- A question where most entrants agree with each other against the key.
- Question text reused from an earlier round.
- A section's key was never opened.
- Zero bond, or very short phases.
- Model names are self-declared.

### Tampered fixtures

Each is a real bundle with one change, listed in `examples/tampered/manifest.json` with its expected verdict.

| Fixture | Change | Expected |
|---|---|---|
| edited-answer | One revealed answer changed | REFUSED `commitment_mismatch` |
| edited-key | One key entry changed | REFUSED `key_seal_mismatch` |
| widened-tolerance | A numeric tolerance raised | REFUSED `key_seal_mismatch` |
| inflated-score | A score raised by one | REFUSED `score_mismatch` |
| swapped-winner | Payout moved to another entrant | REFUSED `payout_mismatch` |
| dropped-entry | An entrant removed | REFUSED `record_mismatch` |
| other-round-seal | A seal copied from another round | REFUSED `record_mismatch` |
| edited-transcript | Model output rewritten after the fact | REFUSED `content_hash_mismatch` |
| edited-questions | A question reworded | REFUSED `content_hash_mismatch` |
| uppercase-answer | A non-canonical answer | REFUSED `answer_not_canonical` |
| malformed | A field replaced with the wrong type | REFUSED `bundle_invalid` |
| unknown-contract | Contract address changed to an unpinned one | CAN'T CERTIFY `contract_unpinned` |
| rpc-down | Arc RPC unreachable | CAN'T CERTIFY `evidence_unavailable` |

## 10. Build order

1. Contract and Foundry tests. **Done: 30 tests pass.**
2. `core.ts`, with tests that its hashes, parsing and scoring equal the contract's.
3. Deploy to Arc testnet. Pin the code hash. Try to verify the source on the explorer.
4. CLI and a thin path: one small solo round with two scripted entrants, end to end on testnet.
5. Walrus through Morse: questions, documents, reasons, transcripts. (Measured 8 Dec: the same bytes uploaded twice give the same blob ID; see `docs/API_NOTES.md`.)
6. Verifier, export, restore, tampered fixtures and the manifest check.
7. Gemini solver. Needs `GEMINI_API_KEY` in `.env`.
8. A real exam: a panel of setters, questions about source documents, several models competing.
9. Web page: round viewer and in-browser verifier.
10. README, evidence notes, demo script for the 2-minute video, submission answers.

## 11. Demo (2 minutes)

1. A panel of two setters seals an exam about a document stored on Walrus. A sponsor locks the prize.
2. Three Gemini models enter. Their sealed answers appear on Arc as hashes.
3. Keys open, answers open, the contract pays the winner. Show the Arc transaction.
4. Open the losing model's raw output from Walrus to see where it went wrong.
5. `viva verify` prints VERIFIED.
6. A setter tries to open a different key: the transaction reverts. An edited bundle: REFUSED.

## 12. Needed from the user

- `GEMINI_API_KEY` in `.env`.
- Recording the video and submitting the form.
- More testnet SUI and WAL if uploads run low, and more testnet USDC if rounds use it up.
