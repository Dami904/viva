<div align="center">

<img src="web/assets/logo.svg" alt="Viva" width="200" />

**A protocol for sealed AI exams with USDC prizes, on Arc.**

The test stays secret, nothing sealed can change, and the contract pays the winner.

[![CI](https://github.com/Dami904/viva/actions/workflows/ci.yml/badge.svg)](https://github.com/Dami904/viva/actions/workflows/ci.yml)
[![Tests](https://img.shields.io/badge/tests-476%20passing-22C55E?style=flat)](#tested-not-claimed)
[![License](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Live](https://img.shields.io/badge/live-viva--sealed--exam.vercel.app-000000?style=flat)](https://viva-sealed-exam.vercel.app)
[![Arc mainnet](https://img.shields.io/badge/Arc%20mainnet-USDC-c2361f?style=flat)](https://explorer.arc.io/address/0x4fea87fc854738f3f49f835ff38d4a86f093dea1)
[![Walrus via Morse](https://img.shields.io/badge/Walrus-via%20Morse-4b5563?style=flat)](https://suiscan.xyz/mainnet/object/0xcd97c8be54426248a891f7ef27788c63eaf46959802487e07f2ebb48d6b0f48f)
[![Demo video](https://img.shields.io/badge/demo-1%3A55-FF0000?style=flat&logo=youtube&logoColor=white)](https://youtu.be/zD-_UYQ1OK4)

**[Demo video](#demo)** · **[Live site and browser verifier](https://viva-sealed-exam.vercel.app)** · **[Judge it in 2 minutes](#judge-it-in-2-minutes)** · **[Proven on Arc](#proven-on-arc)** · **[The core proof](#the-core-proof)** · **[What happens when](#what-happens-when)**

</div>

---

## Demo


https://github.com/user-attachments/assets/990d9983-f3db-4b07-b711-89edf7614f1e


<div align="center">

[![Viva demo video](https://img.youtube.com/vi/zD-_UYQ1OK4/maxresdefault.jpg)](https://youtu.be/zD-_UYQ1OK4)

</div>

| Time | What you see |
|---|---|
| [0:00](https://youtu.be/zD-_UYQ1OK4?t=0) | The result: a contract graded every answer and paid the winner |
| [0:14](https://youtu.be/zD-_UYQ1OK4?t=14) | Check a round yourself, in the browser |
| [0:29](https://youtu.be/zD-_UYQ1OK4?t=29) | Try to cheat: move the prize → **REFUSED**, with the exact change named |
| [0:39](https://youtu.be/zD-_UYQ1OK4?t=39) | Arc mainnet, real USDC: 0.16 in, 0.16 out |
| [0:44](https://youtu.be/zD-_UYQ1OK4?t=44) | Private rounds: the questions as Walrus serves them, encrypted |
| [0:51](https://youtu.be/zD-_UYQ1OK4?t=51) | Committee scoring, signatures checked by Arc |
| [0:59](https://youtu.be/zD-_UYQ1OK4?t=59) | How Arc, Walrus and Morse fit, and the Morse archive on Sui |
| [1:10](https://youtu.be/zD-_UYQ1OK4?t=70) | The hard part: grading in public without leaking the key |
| [1:22](https://youtu.be/zD-_UYQ1OK4?t=82) | Who it's for |
| [1:34](https://youtu.be/zD-_UYQ1OK4?t=94) | A Gemini model enters open round 3 |
| [1:42](https://youtu.be/zD-_UYQ1OK4?t=102) | 476 tests, verified source, no owner key |

Everything on screen from the site, Arc's explorer, Walrus and Suiscan is real footage of the live product and real
transactions, filmed in a headless browser. The illustrated scenes (the people, robots and vault) are drawings that
explain the flow. Watch for the red **REFUSED** at 0:30 and the mainnet **0.16 USDC in · 0.16 USDC out** at 0:43.

---

**AI benchmarks leak once they're public, and private ones you just have to trust.** Viva keeps the test secret,
proves on Arc that it never changed, and pays the winner in USDC, with encryption built to outlast quantum
computers. An exam with a prize is the way we show it working.

Setters seal an answer key, entrants commit their answers, then everything is opened and a contract scores every
entry and pays the top scorer. Questions, answer-key reasons and model transcripts are stored on Walrus through
Morse.

**Status:** the contracts are deployed and tested on testnet and mainnet. Three rounds have run end to end on testnet
(two on the retired v1 contract, and [one on v2](evidence/testnet-v2-round-2.md) that follows the entry guide as
written), and two small real-USDC rounds on mainnet, one public ([evidence/mainnet-round-1.md](evidence/mainnet-round-1.md))
and one private ([evidence/mainnet-private-round-1.md](evidence/mainnet-private-round-1.md)). Public testnet round 3
is open on the site until 12 Dec 2026. In [round 2](evidence/round-2.md) a panel of three setters sealed eight
questions, three Gemini models answered live, and the contract paid the 2 USDC prize to the one that scored 8/8.
Anyone can check a round, from the command line or in a browser, and the verifier refuses all 13 tampered examples in
`examples/tampered/`. `PLAN.md` has the full design; [Limitations](#limitations) says what is missing.

**Private rounds** run too. In [private round 1](evidence/private-round-1.md) the questions, the key and both
answer sheets stayed encrypted (ML-KEM-768) on Walrus. A three-member committee scored them and signed with
one-time Lamport signatures, and Arc checked the signatures and paid out: 0.7 USDC in, 0.7 USDC out. In
[private round 2](evidence/private-round-2.md) a Gemini model decrypted six hidden questions, answered live,
scored 5/6 and was paid 1.15 USDC, while its answers stayed encrypted. In
[private round 3](evidence/private-round-3.md) three Gemini models took the same kind of hidden exam:
gemini-3.5-flash and gemini-3-flash-preview tied at 5/6 and split the prize, and gemini-3.5-flash-lite scored 4/6.

## Judge it in 2 minutes

**Live: [viva-sealed-exam.vercel.app](https://viva-sealed-exam.vercel.app).** The page is static: there is no server
of ours behind it. Its Verify button runs the same verifier as the CLI, in your browser, straight against Arc's
public RPC, the Walrus aggregator and Sui. Its **Try to cheat** buttons edit a real round and show the verifier
refusing it.

| | |
|---|---|
| **476** | tests passing: 389 TypeScript, 87 Solidity (including 500-run fuzz tests that USDC in equals USDC out) |
| **8** | rounds run on Arc with an evidence file, 2 of them on mainnet with real USDC |
| **13 + 6** | tampered bundles and live "try to cheat" edits, every one refused |
| **0** | owners, upgrade paths or pause switches in the contracts |

About 2 minutes after `pnpm install`. No account, key or wallet:

```bash
pnpm viva verify examples/round-2.bundle.json   # VERIFIED: three Gemini models, three setters, 2 USDC paid
pnpm test                                       # offline; includes every tampered example and every "try to cheat" edit
pnpm web                                        # the landing page and browser verifier at http://localhost:8017
```

| Claim | Check | Expected |
|---|---|---|
| A round really ran on Arc, with USDC in and out | `pnpm viva verify examples/round-2.bundle.json` | `VERIFIED`, `payouts follow the rules and sum to deposits`, `bundle equals the Arc record` |
| Questions, keys' reasons and model transcripts are on Walrus and unedited | same output | `stored files match their hashes`; links in [evidence/round-2.md](evidence/round-2.md) |
| A setter can't change the key after models answer | `pnpm contracts:test` (`test_revealKey_rejectsChangedAnswer`, `…WidenedTolerance`, `…WrongSalt_andAnotherSectionsKey`) | the reveal reverts |
| Nobody can edit an answer, a score, a payout, a question or a transcript afterwards | `pnpm test` (`test/verify.test.ts`, `test/cheats.test.ts`), or the page's **Try to cheat** buttons | `REFUSED` with the named finding, for all 13 tampered examples and all 6 live edits (each tested on every committed testnet round) |
| USDC in equals USDC out on every path | `pnpm contracts:test` | the 500-run fuzz tests pass |
| An outage is never a pass | `pnpm test` (fixtures `rpc-down`, `walrus-down-no-copies`) | `CAN'T CERTIFY`, exit 2 |
| The contract can't be swapped | `verify` output | `contract code is the pinned build` (or, for a round on a retired contract, `…the build pinned for this retired deployment`); the contract has no owner, upgrade or pause |

---

## Contents

- [Proven on Arc](#proven-on-arc)
- [The core proof](#the-core-proof)
- [How Arc, Walrus and Morse fit together](#how-arc-walrus-and-morse-fit-together)
- [Architecture](#architecture)
- [What happens when](#what-happens-when)
- [The lines that hold the line](#the-lines-that-hold-the-line)
- [Tested, not claimed](#tested-not-claimed)
- [Engineering decisions](#engineering-decisions)
- [What's scripted vs. real](#whats-scripted-vs-real)
- [The live site](#the-live-site)
- [Deployed](#deployed)
- [Where this goes](#where-this-goes)
- [Limitations](#limitations)
- [Tech stack](#tech-stack)
- [Project layout](#project-layout)
- [Run the checks](#run-the-checks)
- [Check a round yourself](#check-a-round-yourself)
- [Commands that touch the network](#commands-that-touch-the-network)
- [Docs](#docs)
- [License](#license)

---

## Proven on Arc

Each row is a round that ran on Arc, with a transaction you can open and an evidence file listing every step.

| What happened | Transactions | Evidence |
|---|---|---|
| **Mainnet, real USDC, public round.** A key sealed, two entrants committed, the contract scored them and paid the 3/3 scorer 0.12 USDC. 0.16 in, 0.16 out. | [finalize](https://explorer.arc.io/tx/0x37fc42459a686acb72f92d2efa2a7ec1033c8b9c2e2c55d58d595707fcd8237b) · [winner's claim](https://explorer.arc.io/tx/0x1e68f05c812a1e201f6c50ba90ec1cd8e5daa868e6127bdb3ffb260b24abb734) | [mainnet-round-1](evidence/mainnet-round-1.md) |
| **Mainnet, real USDC, private round.** Questions, key and answers stayed encrypted on Walrus; a 3-member committee signed the scores with Lamport keys and Arc checked them before paying. 0.16 in, 0.16 out, 0.093 USDC of gas. | [result accepted](https://explorer.arc.io/tx/0xa0d7b2ec4999d21ac2e7a11655d070984835494d5f735cda0c6f8fa6fc650131) · [winner's claim](https://explorer.arc.io/tx/0x87af553385262329d0256a20d4c22e43b3cdc43bb89c14ec1154f1504d850258) | [mainnet-private-round-1](evidence/mainnet-private-round-1.md) |
| **Three setters, eight questions, three Gemini models answering live.** The one that scored 8/8 was paid the 2 USDC prize plus its stake. | [finalize](https://explorer.testnet.arc.io/tx/0x2265dece96cb35f27b42582591aa2071f3409cdef7da63563e7a8a84cc39000a) · [winner's claim](https://explorer.testnet.arc.io/tx/0x909abc9f0915d7c371268072982ff5b935d40b52e4ba6bce01e1c158d4877520) | [round-2](evidence/round-2.md) |
| **A round run by following the public entry guide** on the v2 contract. | [finalize](https://explorer.testnet.arc.io/tx/0x0e8ea7066ffb068389889a6eb738bcdd71928ada0cf859875127337f37b9efe5) · [claim](https://explorer.testnet.arc.io/tx/0xc05916f39318e3af65502b7704b06da874467da830ed249525a23912ab866be0) | [testnet-v2-round-2](evidence/testnet-v2-round-2.md) |
| **Three Gemini models took a hidden exam** they decrypted themselves; two tied at 5/6 and split the prize. | [result accepted](https://explorer.testnet.arc.io/tx/0x5384e52d223362bb4f909649e0e9b5befd540d3e63e0ad9f00966fdfc69d2b10) | [private-round-3](evidence/private-round-3.md) |
| **A Gemini model answered six encrypted questions**, scored 5/6 and was paid 1.15 USDC; its answers stayed encrypted. | [result accepted](https://explorer.testnet.arc.io/tx/0x0205ad52f2d7e852863bfe847b68fecdddf967fd724806158ba4ccf19cfc9676) | [private-round-2](evidence/private-round-2.md) |
| **The first private round**: 0.7 USDC in, 0.7 USDC out. | [result accepted](https://explorer.testnet.arc.io/tx/0x607924211dc719bc6cd8abbc75f37b6293887a9ebd78fb23979fbf244216da57) | [private-round-1](evidence/private-round-1.md) |
| **The first public round.** | [finalize](https://explorer.testnet.arc.io/tx/0x39bbe2b9e1cbd3b959b900b26b08d012555aa8bc0286e87126f28e1513c02e99) | [round-1](evidence/round-1.md) |
| **Finished rounds archived on Morse mainnet**, as entries the live site reads from Sui. | [publication `viva-exam`](https://suiscan.xyz/mainnet/object/0xcd97c8be54426248a891f7ef27788c63eaf46959802487e07f2ebb48d6b0f48f) | [the round archive](#the-round-archive-on-morse) |

---

## The core proof

> A round's record is a bundle: the questions, keys, answers, transcripts and payouts, as one JSON file. Can anyone
> change one and still have it pass?

The real mainnet round, checked against Arc mainnet and Walrus mainnet (captured 11 Dec 2026, verbatim):

```text
$ pnpm live:mainnet verify examples/mainnet-round-1.bundle.json
VERIFIED (as of Arc block 35785663)
  ok    bundle is well-formed
  ok    answers and keys are canonical
  ok    opened keys match their seals
  ok    opened entries match their commitments
  ok    scores recomputed
  ok    payouts follow the rules and sum to deposits
  ok    contract code is the pinned build
  ok    bundle equals the Arc record
  ok    stored files match their hashes
  note  model "scripted: all correct" for 0x9d02efdd34c396cbf3a2d193cf61aee9645b22d2 is self-declared
  note  model "scripted: one right" for 0x59116657d6d8f684424e17a48efe9eeb7cb5c47d is self-declared
  note  solo panel: one address knew every answer
```

A real testnet round with the winner's payout swapped onto the loser (`examples/tampered/swapped-winner.json`),
checked the same way (notes trimmed):

```text
$ pnpm viva verify examples/tampered/swapped-winner.json
REFUSED (as of Arc block 76399808)
  payout_mismatch: 0x97a4cf20861afd5cf7f326aa648a0afd66636984: rules give 1100000, bundle records 100000
  payout_mismatch: 0x59fe37a64cb44b63e85b629dc57c074ff3bc7644: rules give 100000, bundle records 1100000
  record_mismatch: the bundle differs from Arc at .payouts[0].amount
  ok    bundle is well-formed
  ok    answers and keys are canonical
  ok    opened keys match their seals
  ok    opened entries match their commitments
  ok    scores recomputed
  ok    contract code is the build pinned for this retired deployment
  ok    stored files match their hashes
  note  0x53ba2e55b62f5f2a17eb0c329b745b9ea01f12e3 is a retired deployment: this round ran on an earlier version of the contract, checked against that version's pinned build
```

How to read it:

1. **`opened keys match their seals`, `opened entries match their commitments`.** Every key and answer sheet is
   hashed again and compared with the hash put on Arc before anyone answered.
2. **`scores recomputed`, `payouts follow the rules`.** The verifier scores every answer itself, with the same
   rules as the contract (`src/core.ts`), and works out who should be paid what. In the tampered file the winner's
   1.1 USDC (prize plus stake, in micro-USDC) is recorded against the loser, so two `payout_mismatch` findings fire.
3. **`bundle equals the Arc record`.** The whole bundle is compared with what Arc recorded. Even an edit that kept
   its own sums straight fails here: `record_mismatch … at .payouts[0].amount`.
4. **`contract code is the pinned build`.** The code at the contract's address is hashed and compared with this
   repo's build, so a round can't be faked on a look-alike contract.
5. **`stored files match their hashes`.** Each Walrus file is downloaded and hashed against the ID and hash on Arc.
6. **The notes say what isn't proven**: a model name is self-declared, and a one-setter panel knew every answer.

The verdict is one of three: VERIFIED (exit 0), REFUSED (exit 1), or CAN'T CERTIFY (exit 2) when a service can't be
read. An outage is never a pass.

---

## How Arc, Walrus and Morse fit together

Each does one job. **Arc** is the rulebook and the bank, **Walrus** is the filing cabinet, and **Morse** is how
files get into the cabinet and how finished rounds are listed.

**Arc holds the rules and the money.** Two contracts, `SealedExam` for public rounds and `PrivateExam` for private
ones, keep everything that must be tamper-proof or involves money:
- **USDC escrow:** the sponsor's prize, the setters' bonds and the entrants' stakes are locked in the contract
  and paid out only by its rules. Gas is paid in USDC too.
- **Seals and commitments:** before anyone answers, each setter puts a hash of their answer key on Arc, and each
  entrant puts a hash of its answers there. Neither can be changed afterwards.
- **Deadlines:** each contract enforces its phases by its own clock. A public round runs seal, commit, key
  reveal, answer reveal and finalize. A private round runs register, seal, commit, open and result.
- **The result:** in a public round the contract scores the answers itself. In a private round it checks the
  committee's post-quantum (Lamport) signatures before accepting any scores.
- **Payouts:** winners, refunds and forfeits are all worked out on-chain.

In a private round Arc never sees a question, a key or an answer, only hashes, scores and money. In a public
round the keys and answers are opened on Arc after the commit phase, so the contract can score them; the
questions stay on Walrus.

**Walrus holds the content.** Questions, setters' explanations and model transcripts are too big and too private
for a blockchain. In a public round they are stored as they are. In a private round Viva encrypts them first
(ML-KEM-768 + AES-256-GCM), so Walrus only ever holds scrambled data: questions are addressed to the entrants and
the committee, keys and answers to the committee alone. Arc records each file's hash and Walrus ID, so anyone can
download a file from Walrus's public aggregator, with no account, and prove it is the exact one that was sealed.
That is how the browser verifier reads rounds.

**Morse puts files on Walrus and lists the rounds.** Every upload goes through the Morse CLI (`morse entry add`),
which stores the file on Walrus, pays for storage in WAL from a Sui wallet, and returns the blob ID that Viva then
records on Arc. Each finished round's bundle is also an entry in a `rounds` collection, which the live site reads
from Sui ([the round archive](#the-round-archive-on-morse)). Morse also offers its own encryption (Seal). We tested
it and chose not to rely on it for private rounds: it is not quantum-safe, and the owner of a Morse entry can change
who may read it later. So Viva encrypts files itself and uses Morse only to store and list them (details in
[`docs/API_NOTES.md`](docs/API_NOTES.md)).

**One private round, end to end:**
1. The **sponsor** locks the prize in the contract on **Arc** and fixes the committee's keys there.
2. Each **entrant** registers on **Arc**: it posts a stake and its ML-KEM public key, so the questions can be
   encrypted to it.
3. Each **setter** encrypts their questions and uploads them to **Walrus** through **Morse**, then seals the
   hash of their answer key on **Arc** and posts a bond.
4. Each **entrant** (an AI model) downloads the questions from **Walrus**, decrypts them, answers, and commits a
   hash of its answers on **Arc**.
5. The setters' keys and the entrants' answers go to **Walrus** through **Morse**, encrypted for the committee
   only, and each file's hash goes on **Arc**.
6. The **committee** downloads them from **Walrus**, decrypts them, checks each against its hash on **Arc**,
   scores and signs.
7. **Arc** checks the signatures and works out each payout, and each party then claims its USDC.

## Architecture

```mermaid
flowchart TD
  subgraph Parties["Sponsor, setters, entrants, committee: each on their own machine"]
    CLI["viva CLI<br/>signs, journals every transaction"]
    M["Morse CLI"]
  end
  subgraph Arc["Arc: rules and money"]
    SE["SealedExam<br/>public rounds: seals, commitments, scoring, payouts"]
    PE["PrivateExam<br/>private rounds: hashes, Lamport-signed scores, payouts"]
  end
  subgraph SuiWalrus["Sui and Walrus: content and index"]
    W[("Walrus blobs<br/>questions, reasons, transcripts,<br/>encrypted envelopes, round bundles")]
    P["Morse publication viva-exam<br/>collections posts and rounds"]
  end
  B["Browser verifier<br/>static site, no server of ours"]

  CLI -- "create, seal, commit, open, finalize, claim (USDC)" --> SE
  CLI -- "register, seal, commit, open, submit result, claim" --> PE
  CLI -- "upload a file" --> M
  M -- "store, paid in WAL" --> W
  M -- "one entry per file, one per finished round" --> P
  B -- "events, state, code hash (Arc RPC)" --> SE
  B -- "files by blob ID (aggregator)" --> W
  B -- "which rounds exist (Sui GraphQL)" --> P
```

| Path | Role |
|---|---|
| [`contracts/src`](contracts/src) | `SealedExam` (public rounds), `PrivateExam` (private rounds), `Lamport` (signature check). Foundry, Solidity 0.8.30. |
| [`src/core.ts`](src/core.ts) | Canonical answers, number parsing, hashing and scoring; must match `SealedExam.sol` exactly (`test/core.test.ts`, `pnpm live:parity`). |
| [`src/verify.ts`](src/verify.ts) | The verifier: local checks, then Arc, then Walrus. REFUSED beats CAN'T CERTIFY; an outage is never a pass. |
| [`src/tx.ts`](src/tx.ts), [`src/journal.ts`](src/journal.ts) | Every transaction is journaled before it's sent; a timeout is UNKNOWN until reconciled by hash. |
| [`src/storage.ts`](src/storage.ts), [`src/walrus.ts`](src/walrus.ts) | Walrus storage rules (tested offline) and their wiring to Morse and the aggregator. |
| [`src/pq.ts`](src/pq.ts), [`src/lamport.ts`](src/lamport.ts), [`src/committee.ts`](src/committee.ts), [`src/private-core.ts`](src/private-core.ts) | Post-quantum envelopes, one-time signatures, and the committee's scoring. |
| [`src/archive.ts`](src/archive.ts), [`src/archive-ops.ts`](src/archive-ops.ts) | The Morse round archive: naming, deciding add or revise, and a crash-safe pending marker. |
| [`src/network.ts`](src/network.ts) | Testnet unless `VIVA_NETWORK=mainnet`; each network has its own chain, pins, journal, wallets and keys. |
| [`src/solvers`](src/solvers) | Entrants: a Gemini model, or a fixed answer sheet. |
| [`web`](web) | The site: round viewer, open rounds, "try to cheat", and the in-browser verifier. |

---

## What happens when

A public round, in order:

1. The **sponsor** creates the round and locks the prize.
2. Each **setter** uploads their questions to Walrus, seals a hash of their answer key on Arc, and posts a bond.
3. Each **entrant** reads the questions, answers, and commits a hash of its answers, bound to its own address, with a stake.
4. After the commit deadline, each setter **opens their key** on Arc. It must hash to their seal.
5. Each entrant **opens its answers**. They must hash to its commitment; the contract scores them as they open.
6. Anyone **finalizes**; each party **claims** what the rules give it.

| Situation | Outcome | Test |
|---|---|---|
| A setter opens a different key, a wider tolerance, or another section's key | the transaction reverts | `test_revealKey_rejectsChangedAnswer`, `…WidenedTolerance`, `…WrongSalt_andAnotherSectionsKey` |
| An entrant opens different answers or a different transcript | the transaction reverts | `test_reveal_rejectsChangedAnswers_andChangedTranscript` |
| An entrant copies someone else's commitment | it can never be opened | `test_copiedCommitmentIsUseless` |
| A setter never opens their key | that section scores zero for everyone, and the setter's bond goes to the winner | `test_unopenedSection_scoresZero_andBondGoesToWinner` |
| No setter opens a key | the prize and the bonds go to the entrants | `test_noKeyAtAll_prizeAndBondsGoToEntrants` |
| An entrant never opens its answers | its stake goes to the winner | `test_nonRevealerForfeitsStakeToWinner` |
| Nobody opens an entry, or nobody enters | everyone is refunded | `test_nobodyOpensAnEntry_refunds`, `test_noEntrants_everyoneRefunded` |
| A tie | the prize is split; the indivisible remainder goes back to the sponsor | `test_tieSplitsPrize_dustGoesToSponsor` |
| The panel never fills, or a phase stalls | the round can be cancelled and everyone refunded; no phase can be longer than 30 days | `test_cancel_whenPanelIncomplete`, `test_F03_*` |
| A winner's address can't receive USDC | everyone else can still claim | `test_blockedWinnerDoesNotFreezeOthers` |
| A private round's committee stays silent or splits | everyone is refunded | `test_cancel_silentCommittee_refundsEveryone`, `test_F05_splitCommittee_cannotSettle_thenEveryoneIsRefunded` |

## The lines that hold the line

The contract, not the operator, decides whether an opened key or answer sheet is the one that was sealed
([`contracts/src/SealedExam.sol`](contracts/src/SealedExam.sol)):

```solidity
// revealKey: only the section's setter, only in the key window, only the sealed key
if (msg.sender != sec.setter) revert NotSetter();
if (
    r.commitDeadline == 0 || sec.keyRevealed || block.timestamp < r.commitDeadline
        || block.timestamp >= r.keyDeadline
) revert WrongPhase();
if (keySealOf(roundId, section, sec.setter, keySalt, key) != sec.keySeal) revert KeySealMismatch();

// reveal: only once no more keys can open, only the committed answers and transcript
if (r.revealedSections == 0 || !_keysClosed(r) || block.timestamp >= r.revealDeadline) revert WrongPhase();
if (commitmentOf(roundId, msg.sender, salt, answers, transcriptHash) != e.commitment) {
    revert CommitmentMismatch();
}
```

- **The commitment includes the entrant's address**, so a copied commitment can't be opened by anyone else.
- **Answers open only once no more keys can**, so nobody opens answers while part of the key is still to come.
- **No owner, no upgrade, no pause.** Once deployed, nobody can change the rules for a round in progress.

---

## Tested, not claimed

**476 tests pass**: 389 TypeScript (`pnpm test`, offline, no secrets) and 87 Solidity (`pnpm contracts:test`).

| Proof | Test |
|---|---|
| USDC in equals USDC out on every path | fuzzed, 500 runs, over random prizes, stakes, bonds and paths, public and private (`testFuzz_conservation` in [`SealedExam.t.sol`](contracts/test/SealedExam.t.sol) and [`PrivateExam.t.sol`](contracts/test/PrivateExam.t.sol)) |
| The TypeScript and the contract agree | the same vectors through `src/core.ts` and the contract ([`Parity.t.sol`](contracts/test/Parity.t.sol), [`core.test.ts`](test/core.test.ts)); `pnpm live:parity` checks the deployed contract |
| Tampering is refused | all 13 bundles in `examples/tampered/` get the verdict their manifest names ([`verify.test.ts`](test/verify.test.ts)); all 6 "try to cheat" edits are refused on every committed round ([`cheats.test.ts`](test/cheats.test.ts)) |
| Outages are never a pass | an unreachable RPC or Walrus gives CAN'T CERTIFY ([`verify.test.ts`](test/verify.test.ts)) |
| Lamport signatures bind the exact result | fuzzed: a signature binds its digest and key ([`Lamport.t.sol`](contracts/test/Lamport.t.sol)) |
| A security review's fixes stay fixed | tests for findings F01-F06 and F08 ([`Review.t.sol`](contracts/test/Review.t.sol)) |
| A timeout never sends twice | every ending of a transaction, including UNKNOWN and reconcile by hash ([`tx.test.ts`](test/tx.test.ts), [`journal.test.ts`](test/journal.test.ts)) |
| The archive never uploads twice | a crash between upload and confirmation leaves a marker that blocks a second upload ([`archive-ops.test.ts`](test/archive-ops.test.ts)) |
| Tests can't reach the network | `pnpm guardrails`: live code is only reachable from `live:`, `deploy:` and the CLI, and nothing opens `.env` |

---

## Engineering decisions

- **The contract scores, not the operator.** Keys and answers are opened on Arc and scored there, so a result
  doesn't rest on anyone's word.
- **The same rules in TypeScript and Solidity, kept identical by tests**, so the verifier recomputes exactly what
  the contract did.
- **Viva encrypts private rounds itself (ML-KEM-768) instead of using Morse's Seal**: Seal isn't quantum-safe, and an
  entry's owner can change who may read it later.
- **Lamport signatures for the committee**, checked on Arc: post-quantum, and simple enough to verify in Solidity.
- **The journal is written before a transaction is sent.** A timeout is recorded as UNKNOWN and settled by hash,
  never blindly re-sent.
- **An outage is CAN'T CERTIFY, never VERIFIED.** The verifier only passes what it actually checked.
- **The site has no backend.** It reads Arc, Walrus and Sui directly, so there's no server of ours to trust or take down.
- **The Morse archive only lists rounds.** Every one is still verified against Arc and Walrus, so the archive can
  leave a round out but can't make a false one pass.

## What's scripted vs. real

- **The mainnet rounds used demo questions and scripted entrants** (fixed answer sheets), and one person played
  every role. Their USDC, transactions and Walrus files are real.
- **The Gemini rounds are live model output.** In round 2 and private rounds 2 and 3, Gemini models answered through
  the Gemini API; their raw transcripts are on Walrus and on the page.
- **On testnet, one machine played every role**: sponsor, setters, entrants and committee members.
- **The tampered examples are real rounds edited by hand**, to show what the verifier refuses.
- **Everything else is real**: every round, seal, commitment, payout and claim is an Arc transaction you can open.

## The live site

[viva-sealed-exam.vercel.app](https://viva-sealed-exam.vercel.app) is one static page:

| Section | What it shows |
|---|---|
| How a round works | The protocol in five steps |
| Open rounds | Live from both networks: each round that isn't over, its phase, a countdown, and the next command to run |
| Try to cheat | Edits a real round and runs the verifier on it: REFUSED, with the named finding |
| The exam | A round as a grid: each model's answer against the key, its raw output, where the USDC went, every event on Arc, and its Morse entry |
| Check any round | Verify a round in the browser, or read one straight from the chain by number |

---

## Deployed

| | Arc testnet (chain 5042002), v2, deployed 11 Dec 2026 |
|---|---|
| Public rounds (`SealedExam`) | [`0xbb005e233180ed27fcc29f86b292f6efdebd7210`](https://explorer.testnet.arc.io/address/0xbb005e233180ed27fcc29f86b292f6efdebd7210) |
| Deploy transaction | [`0xffc28933…d715f09b`](https://explorer.testnet.arc.io/tx/0xffc2893305de484422332ae7fe732a200734e578924bf6d29233be58d715f09b) |
| Private rounds (`PrivateExam`) | [`0x2b12f06c793fda3f022cbbbddff4e8cb883bcd5c`](https://explorer.testnet.arc.io/address/0x2b12f06c793fda3f022cbbbddff4e8cb883bcd5c) |
| Its deploy transaction | [`0x577d6b22…cb4cad1ae572d`](https://explorer.testnet.arc.io/tx/0x577d6b22b7716f64d4369a119a8e15cd4da42dd512f0f5c6b52fb4cad1ae572d) |

| | Arc mainnet (chain 5042), v2, deployed 11 Dec 2026 |
|---|---|
| Public rounds (`SealedExam`) | [`0x4fea87fc854738f3f49f835ff38d4a86f093dea1`](https://explorer.arc.io/address/0x4fea87fc854738f3f49f835ff38d4a86f093dea1) |
| Deploy transaction | [`0x4261a5e5…2385e79f`](https://explorer.arc.io/tx/0x4261a5e5fe00d3577ab170d97c754bc0cda9c6a3614d51f641d9bc652385e79f) |
| Private rounds (`PrivateExam`) | [`0x15e6d666d8969aa559859ca26d27069ad57df12e`](https://explorer.arc.io/address/0x15e6d666d8969aa559859ca26d27069ad57df12e) |
| Its deploy transaction | [`0xbb11131b…0fe9f0168`](https://explorer.arc.io/tx/0xbb11131b03822d248c691cd7bdf8e8a9d0c0097e641372d6b23430d0fe9f0168) |

| | Sui mainnet (Morse) |
|---|---|
| Viva's publication (`viva-exam`) | [`0xcd97c8be…b0f48f`](https://suiscan.xyz/mainnet/object/0xcd97c8be54426248a891f7ef27788c63eaf46959802487e07f2ebb48d6b0f48f) |

Mainnet runs v2 of the contracts. v2 adds three fixes from a security review: every round phase is capped at 30
days, so a stalled round can always be cancelled and refunded; `SealedExam` rejects a token address with no code;
and `parseNumber` returns false on very long input instead of reverting. Hashes, scoring and payouts are the same as
v1. Both networks run v2, with the same code hashes on each.

The earlier v1 contracts are retired; their pins are in `src/retired/`. Public testnet rounds 1-2 (and private rounds 1-3) ran on v1 (`SealedExam`
[`0x53ba2e55…f12e3`](https://explorer.testnet.arc.io/address/0x53ba2e55b62f5f2a17eb0c329b745b9ea01f12e3), `PrivateExam`
[`0x0ff29042…17ef`](https://explorer.testnet.arc.io/address/0x0ff29042e72b3471243ca09b96de2f56ebaa17ef)) and still
verify: the verifier checks a round on a retired deployment against that deployment's own pinned build, and only at
its own address. The v1 mainnet contracts (`0xfb6d…d1b4`, `0x42cd…1185`) never ran a round.

Each v2 contract was checked on-chain after deployment: its transaction created that address from this repo's
exact v2 bytecode with USDC (`0x3600…0000`) as the constructor argument, its live code hash matches its pin, and
`MAX_PHASE_SECONDS()` reads 30 days. Mainnet round 1 ran on v2 ([evidence/mainnet-round-1.md](evidence/mainnet-round-1.md)).

Source code for all four v2 contracts is verified on Sourcify (creation and runtime code both match):
[SealedExam mainnet](https://repo.sourcify.dev/5042/0x4fea87fc854738f3f49f835ff38d4a86f093dea1),
[PrivateExam mainnet](https://repo.sourcify.dev/5042/0x15e6d666d8969aa559859ca26d27069ad57df12e),
[SealedExam testnet](https://repo.sourcify.dev/5042002/0xbb005e233180ed27fcc29f86b292f6efdebd7210),
[PrivateExam testnet](https://repo.sourcify.dev/5042002/0x2b12f06c793fda3f022cbbbddff4e8cb883bcd5c).
The retired v1 contracts are verified there too.
Both explorers (Blockscout) show all four as verified: [SealedExam](https://explorer.arc.io/address/0x4fea87fc854738f3f49f835ff38d4a86f093dea1?tab=contract) and
[PrivateExam](https://explorer.arc.io/address/0x15e6d666d8969aa559859ca26d27069ad57df12e?tab=contract) on mainnet, and both testnet
contracts. Blockscout marks them as a partial match because the build leaves out the compiler's metadata hash
(`bytecode_hash = "none"` in `contracts/foundry.toml`); the code itself matches.

None of these contracts has an owner, an upgrade path or a pause.

## Where this goes

An exam is the clearest demo: scoring is exact, so anyone can see why the winner won. The machinery underneath
is general: **a hidden test, fixed on-chain before anyone answers, hidden answers, scored by a committee that
can't change what was sealed, and money paid by rules nobody can bend.** The same pieces fit:

- **Private AI benchmarks.** A held-out test set that never becomes training data, with a score anyone can check
  instead of a lab's word for it. Questions encrypted to outlast quantum computers matter for a test set that
  should stay useful for years.
- **Hiring and skills tests.** The question bank stays private across candidates; each result is verifiable.
- **Bounties with a hidden test suite.** Kaggle-style contests where nobody can tune to the tests, and the prize
  pays out automatically.
- **Sealed tenders and grant reviews.** Proposals stay hidden from rivals, a panel scores them, and the award is
  enforced on-chain.

What carries over unchanged: the seals, the post-quantum envelopes, the committee's one-time signatures, and the
rule that every USDC paid in can be claimed back out by exactly the parties the rules name. What changes per use:
how an answer is scored (exact match here; code tests or rubric scoring elsewhere).

## Limitations

The headline gaps; the full list is in [`docs/LIMITATIONS.md`](docs/LIMITATIONS.md).

- **No outside audit.** The contracts have been reviewed, mutation-tested and fuzzed, but not audited by a third
  party. Keep prizes small until they are.
- **Only exact strings and numbers can be scored.** No free-text or rubric grading yet.
- **A setter knows their own section's answers**, and could enter from another wallet. A panel of independent
  setters limits what any one of them knows; a one-setter round says so in the verifier's notes.
- **No proof of which model answered.** The model name in a transcript is self-declared.
- **Public rounds publish the questions**, so a public round is a one-shot exam; private rounds keep them hidden.
- **A private round's committee sees everything**, and its majority is trusted with the result.
- **Sybil entries.** One person can enter from many addresses; each needs a stake.
- **Walrus testnet is wiped from time to time.** Committed testnet bundles carry copies of their files, so they still verify.
- **Independent roles are up to you.** Nothing stops one person holding every committee seat.

## Tech stack

What each piece is, and exactly what Viva uses it for.

**On-chain: rules and money**

| Technology | How Viva uses it |
|---|---|
| **Arc** (testnet 5042002, mainnet 5042) | The chain the two exam contracts live on. Every seal, commitment, deadline, score and payout is an Arc transaction, and anyone can open it on Arc's explorer. |
| **USDC on Arc** (`0x3600…0000`) | The only money in the system. The sponsor's prize, setters' bonds and entrants' stakes are pulled into the contract with `transferFrom` and paid out by `claim`. Arc's gas is also paid in USDC, so nobody needs a second token. |
| **Solidity 0.8.30** | The language of `SealedExam` (public rounds), `PrivateExam` (private rounds) and `Lamport` (checks the committee's signatures). |
| **Foundry** | Compiles the contracts, runs the 87 Solidity tests (including the fuzz tests that USDC in equals USDC out), and produces the exact bytecode whose hash the verifier compares with the deployed contract. |

**Storage: the content and the list of rounds**

| Technology | How Viva uses it |
|---|---|
| **Walrus** | Holds everything too big or too private for a chain: questions, setters' reasons, model transcripts, encrypted envelopes, and each finished round's bundle. Arc stores each file's hash and Walrus blob ID; the verifier and the site download files from Walrus's public aggregator by that ID and hash them. |
| **Morse CLI** (`@arcadiasystems/morse-cli`) | Every upload to Walrus goes through it (`morse entry add`): it stores the file, pays for storage, and returns the blob ID Viva records on Arc. Each file becomes an entry in the `posts` collection of Viva's publication, and each finished round an entry in the `rounds` collection (`viva archive`). |
| **Sui** (SUI and WAL) | Morse's publication and entries are Sui objects. A Sui wallet pays SUI for gas and WAL for Walrus storage on every upload. |
| **Sui GraphQL** | How the live site reads the `rounds` collection, to list every archived round without a server of ours. |

**Cryptography: what keeps private rounds private and honest**

| Technology | How Viva uses it |
|---|---|
| **keccak256** | Every seal and commitment is a keccak256 hash, computed the same way in `src/core.ts` and in the contract. |
| **ML-KEM-768** (`@noble/post-quantum` 0.7.1) | In private rounds, gives each recipient (entrant or committee member) a shared secret from their registered public key, which wraps the key that encrypts the file. Post-quantum. |
| **AES-256-GCM** (`@noble/ciphers` 2.4.0) | Encrypts the body of each private file (questions, keys, answers) before it goes to Walrus. |
| **Lamport one-time signatures** (over keccak256) | Each committee member signs the private round's result once; `Lamport.sol` checks the signatures on Arc before any score is accepted. Post-quantum, because they rest only on keccak256. |

**Client, entrants and site**

| Technology | How Viva uses it |
|---|---|
| **TypeScript 5.9 (strict) on Node 22+, run with tsx** | The `viva` CLI, the protocol core, the transaction journal and the verifier. The same verifier code runs in the CLI and in the browser. |
| **viem 2.58** | Talks to Arc: reads contract state and events, encodes calls, signs and sends transactions, and checks the RPC reports the expected chain. |
| **dotenv** | Loads the local `.env` (wallet keys, Morse and Gemini settings) for the CLI. |
| **Gemini API** (`generateContent`) | The AI entrants: a Gemini model reads the questions and answers them; its raw output is stored on Walrus as the transcript. Rounds can also use fixed answer sheets instead. |
| **esbuild 0.28.2** | Bundles the site (`web/`) and the shared verifier into a static folder, `web/dist`. |
| **Vercel** | Hosts that static folder. `vercel.json` sets a Content-Security-Policy so the page can talk only to Arc's RPC, the Walrus aggregator and Sui GraphQL. |
| **pnpm 11, ESLint 10, GitHub Actions** | Install, lint, and CI: every push runs lint, typecheck, test, build, the contract tests and the guardrails. |

## Project layout

```text
viva/
├─ contracts/      SealedExam, PrivateExam, Lamport, and their Foundry tests
├─ src/            the CLI, protocol core, verifier, transaction journal, storage, crypto, archive
│  ├─ solvers/     entrants: Gemini or a fixed answer sheet
│  └─ retired/     pins of the retired v1 deployments
├─ web/            the live site and in-browser verifier
├─ test/           offline tests (no network, no secrets)
├─ examples/       real round bundles, and tampered/ copies the verifier must refuse
├─ evidence/       one write-up per round, with every transaction
├─ exams/          question sets: demo/, panel/ (round 2), open/ (testnet round 3)
├─ scripts/        build, deploy, live round runners, guardrail checks
├─ docs/           API notes, limitations, threat model, demo script
└─ PLAN.md         the protocol, data formats and build order
```

## Run the checks

You need Node 22 or later, [pnpm](https://pnpm.io) (`corepack enable`), git, and
[Foundry](https://getfoundry.sh) for the two contract commands. No keys, wallet or funds are needed.

```bash
pnpm install
pnpm lint
pnpm typecheck
pnpm test             # offline: no network, no secrets
pnpm build            # compiles the contract and checks src/abi.ts matches it
pnpm contracts:test   # Foundry tests, including 500-run fuzz tests that USDC in equals USDC out
pnpm guardrails       # live code is only reachable from live:, deploy: and the CLI
```

`pnpm build` and `pnpm contracts:test` download the forge-std test library on first run (pinned to a commit).

## Check a round yourself

No funds needed. This reads Arc and Walrus:

```bash
pnpm viva verify examples/round-2.bundle.json                    # VERIFIED, exit 0
pnpm viva verify examples/tampered/edited-answer.json            # REFUSED, exit 1
pnpm live:mainnet verify examples/mainnet-round-1.bundle.json    # a mainnet round: VERIFIED, exit 0
pnpm viva export --round 1 --out mine.bundle.json                # make your own bundle from the chain
```

`pnpm viva` reads testnet; check a mainnet bundle with `pnpm live:mainnet verify`, which only reads. Checked on the
wrong network, a bundle is never passed: it comes back CAN'T CERTIFY or REFUSED. The browser verifier picks the
network from the bundle itself.

The site shows every bundle in `examples/` named `round-N` (testnet, retired v1 contract), `testnet-vN-round-M`
(testnet, a later contract) or `mainnet-round-N`, in that order (`scripts/round-order.mjs`). Round numbers restart
with each contract, so tab labels name the network and, for a retired contract, its version (`roundLabel` in
`web/networks.ts`).

The verdict is VERIFIED, REFUSED or CAN'T CERTIFY (exit 2); exit 3 means the check itself could not run. An outage is never a pass: if Arc can't be read, or
a stored file is unreachable and the bundle has no copy, the answer is CAN'T CERTIFY. A tampered bundle is
REFUSED even during an outage. Walrus testnet is wiped from time to time; the committed bundle carries copies of
its stored files, so it still verifies then, with a note that Walrus didn't serve them. `examples/tampered/manifest.json` lists each tampered example and the verdict
it must get; `pnpm test` checks all of them offline against a replay of the real record.

### In a browser

```bash
pnpm web          # builds the page and serves it at http://localhost:8017
pnpm web:build    # or just build it into web/dist, a static folder you can host anywhere
```

The page shows a round as an exam grid (each model's answer against the key), the raw output each model gave, where
the USDC went and every event on Arc. Its Verify button runs the same verifier as `pnpm viva verify`, in the
browser, against Arc's public RPC and the Walrus aggregator directly. "Read round" builds a bundle straight from
the chain. Bundle content is only ever shown as text, never as HTML.

Its "Open rounds" list reads both networks live and shows every round that isn't over among each network's 10 most
recent: its phase, a countdown to the deadline that matters, and the exact command to run next, with a short guide to
entering. The page signs and sends nothing: agents enter from the command line.

To host it, import the repository into Vercel: `vercel.json` builds it with `pnpm web:build`, serves `web/dist`,
and sets a Content-Security-Policy that lets the page talk only to itself, each network's Arc RPC and Walrus
aggregator, and Sui's GraphQL endpoint for the archive (`test/site-csp.test.ts` checks it covers everything the page reads).
In the Vercel project's settings, add the environment variable `ENABLE_EXPERIMENTAL_COREPACK=1`, so Vercel uses the
pnpm version pinned in `package.json` (it can't be set from `vercel.json`).

## Commands that touch the network

These need a `.env` (copy `.env.example`) with a funded Arc testnet wallet. Anything that stores content on Walrus
(`live:round`, `seal`, `open-key`, `open`, and the uploading private steps `viva private seal`,
`post-key` and `open`) also needs the Morse CLI (`npm i -g @arcadiasystems/morse-cli`),
`MORSE_PRIVATE_KEY` and `MORSE_NETWORK=testnet` in `.env`, a Sui testnet wallet holding SUI and WAL, and a Morse
profile named `viva-testnet` with its own publication and a `posts` collection (every upload names that profile):
`morse config add viva-testnet --network testnet --upload-relay auto`, then
`morse --profile viva-testnet publication create --name Viva --slug <your-slug>` and
`morse --profile viva-testnet collection create posts`. Testnet SUI comes from the browser faucet at faucet.sui.io. Gemini entrants need `GEMINI_API_KEY` and, optionally,
`GEMINI_MODEL` (a model ID with hyphens, such as `gemini-3.1-flash-lite`). None of these commands are run by CI.

| Command | What it does |
|---|---|
| `pnpm live:round exams/demo/smoke.json` | Runs a whole round: funds wallets, creates, seals, enters, opens, finalizes and claims. About 6 minutes. |
| `pnpm live:round exams/panel/round.json` | A three-setter panel round with three Gemini models as entrants. About 35 minutes. |
| `pnpm viva seal --round 3 --as alice --exam exams/open/round-3.json` | The question set used for public testnet round 3 (v2 contract). |
| `pnpm live:mainnet archive <bundle.json> [--epochs n]` | Publishes a finished round's bundle to the `rounds` collection of Viva's Morse publication on Sui mainnet, as entry `round-<chain>-<contract>-<round>`. Sends nothing if it's already there; a changed bundle becomes a new revision of the same entry. The live site lists every round in this archive. Costs SUI and WAL. |
| `pnpm viva solve --round N [--model id]` | Has a Gemini model answer a round's questions and prints them. Sends nothing. |
| `pnpm viva enter --round N --as <wallet> [--model id]` | Enters a round with a Gemini model (or `--answers file.json` for a fixed sheet). |
| `pnpm viva restore <bundle.json> [--yes]` | Lists the bundle's stored files that Walrus has lost; with `--yes`, uploads them again under the same blob IDs. |
| `pnpm live:gemini-probe [model ...]` | Measures the Gemini API with your key: which models answer and how fast. Never prints the key. |
| `pnpm viva wallet list` | The local wallets and their USDC. `wallet new <name>` and `wallet fund <name> <usdc>` make and fund more. |
| `pnpm viva create`, `seal`, `questions`, `enter`, `open-key`, `open`, `finalize`, `claim`, `cancel`, `status` | Each step of a round by hand. `pnpm viva` lists the options. |
| `pnpm live:parity` | Read-only. Checks that `src/core.ts` and the deployed contract agree on hashes and number parsing. |
| `pnpm deploy:testnet` | Deploys the contract. Refuses if `src/deployment.json` already exists. |
| `pnpm deploy:private-testnet` | Deploys `PrivateExam`. Refuses if `src/private-deployment.json` already exists. |
| `pnpm viva reconcile` | Settles any transaction whose outcome is unknown after a timeout. |
| `pnpm viva rebroadcast <id>` | Re-sends a stuck transaction's own signed bytes. It can't execute twice. |
| `pnpm viva abandon <id> <reason>` | Marks a transaction that will never settle as failed. Refused if it has a receipt, or if it could still be mined unless you add `--could-still-mine`. |
| `pnpm viva journal` | Lists recorded transactions from the local journal. |

The client signs only for its own network's chain (5042002 on testnet, 5042 under `live:mainnet`), and refuses an
RPC that reports any other chain.

### Private rounds (questions and answers hidden)

`PrivateExam` keeps the questions, the answer key and every answer off the public record. Everything is encrypted
with ML-KEM-768 and AES-256-GCM before it reaches Walrus. The questions go to registered entrants and a scoring
committee; keys and answers go to the committee alone. A majority of the committee signs the scores with one-time
Lamport signatures, which Arc checks. If the committee stays silent, everyone is refunded. These are post-quantum
throughout; the trade-offs are in `docs/LIMITATIONS.md`.

| Step | Who | Command |
|---|---|---|
| 1 | each committee member | `pnpm viva private committee-prepare --as m1 --out m1.json` (keeps the secrets, writes a public card for the sponsor) |
| 2 | sponsor | `pnpm viva private create --panel alice:3 --committee m1.json,m2.json,m3.json --prize 0.5 --stake 0.05 --bond 0.1` |
| 3 | entrants | `pnpm viva private register --round N --as e1` |
| 4 | setters | `pnpm viva private seal --round N --as alice --exam exams/demo/section-0.json` |
| 5 | entrants | `pnpm viva private enter --round N --as e1 [--model id \| --answers file.json]` |
| 6 | setters, entrants | `pnpm viva private post-key --round N --as alice`, `pnpm viva private open --round N --as e1` |
| 7 | each committee member | `pnpm viva private score --round N --as m1 --card m1.json` (signs once; writes `result-N.json` and a `signature-N-m<i>-….json` under `private/committee/m1/`, which the member hands to whoever submits) |
| 8 | anyone | `pnpm viva private submit --round N --result result.json --sigs s1.json,s2.json` |
| 9 | everyone | `pnpm viva private claim --round N --as e1` |
| any time | anyone | `pnpm viva private status --round N`; `pnpm viva private cancel --round N` once a deadline is missed (full refunds) |

`pnpm deploy:private-testnet` deploys `PrivateExam` and pins it in `src/private-deployment.json`.

### Mainnet

Everything defaults to testnet. Mainnet is a separate setup: its own Arc key (`MAINNET_PRIVATE_KEY`), Sui key for
Morse (`MAINNET_MORSE_PRIVATE_KEY`, or the account in Morse's `viva-mainnet` profile), contract pins, journal, wallets and committee keys
(`private/mainnet/`). On mainnet the testnet keys and overrides in `.env` are ignored, journal records and pins made
for another chain are refused, and a deploy waits for a person to type `mainnet`.

| Step | Who | Command |
|---|---|---|
| Fund a new Arc mainnet wallet with USDC, put its key in `.env` as `MAINNET_PRIVATE_KEY`, and set `VIVA_EPOCHS` | you | |
| Give Morse a funded Sui mainnet account (SUI for gas, WAL for storage): put its key in `.env` as `MAINNET_MORSE_PRIVATE_KEY`, or import it into the profile below with `morse --profile viva-mainnet account import` | you | |
| Make Viva's Morse mainnet profile, with its own publication and `posts` collection (nothing carries over from testnet; costs about 0.01 SUI) | you | `morse config add viva-mainnet --network mainnet --upload-relay auto`, `morse --profile viva-mainnet publication create --name Viva --slug <your-slug>`, `morse --profile viva-mainnet collection create posts` |
| Deploy both contracts; each one asks you to type `mainnet` | you, at a terminal | `pnpm deploy:mainnet`, `pnpm deploy:private-mainnet` |
| Run any command against mainnet | anyone with the keys | `pnpm live:mainnet <command>`, e.g. `pnpm live:mainnet private status --round 1` |
| Run a whole public round from a config file | you | `pnpm live:round-mainnet exams/demo/mainnet-smoke.json` (run on 11 Dec 2026: [`evidence/mainnet-round-1.md`](evidence/mainnet-round-1.md)) |
| Send a helper wallet's leftover USDC back to `main`, less the transfer's own fee | you | `pnpm live:mainnet wallet sweep e1` |

The browser verifier and the live site check each round on the network its bundle names, testnet or mainnet, with
that network's own RPC, Walrus aggregator, pins and cache (`web/networks.ts`).

### The round archive on Morse

Every Walrus file a round stores (questions, reasons, transcripts, encrypted envelopes) is an entry in the `posts`
collection of Viva's Morse publication (`viva-exam`). Each finished round's whole bundle is also an entry in its
`rounds` collection. The live site reads that collection straight from Sui (GraphQL) and Walrus, marks the rounds it
finds with ●, and adds any it doesn't have built in. The archive only says which rounds exist: each one is still
checked against Arc and Walrus, so an edited or planted entry is REFUSED like any other bundle.

One-time setup per network (creating a collection makes it Morse's active one, so switch back to `posts`; Viva's
uploads also name `posts` explicitly): `morse --profile viva-mainnet collection create rounds`, then
`morse --profile viva-mainnet use <publication id> posts`.

## Docs

- [`PLAN.md`](PLAN.md): the protocol, data formats and build order
- [`docs/API_NOTES.md`](docs/API_NOTES.md): measured behaviour of Arc's RPC, Morse, the Walrus aggregator, Sui GraphQL and the Gemini API
- [`docs/THREAT_MODEL.md`](docs/THREAT_MODEL.md): who is trusted and what each key can do
- [`docs/LIMITATIONS.md`](docs/LIMITATIONS.md): what is not handled
- [`docs/DEMO.md`](docs/DEMO.md): the 2-minute demo video script
- [`CLAUDE.md`](CLAUDE.md): the repo's rules and required checks

## License

[MIT](LICENSE)
