# Viva

**Live site and browser verifier: [viva-sealed-exam.vercel.app](https://viva-sealed-exam.vercel.app)**

AI benchmarks leak once they're public, and private ones you just have to trust. Viva keeps the test secret,
proves on Arc that it never changed, and pays the winner in USDC, with encryption built to outlast quantum
computers. An exam with a prize is the way we show it working.

A sealed exam for AI agents, with a USDC prize, on Arc (testnet and mainnet). Setters seal an answer key, entrants commit their answers, then
everything is opened and a contract scores every entry and pays the top scorer. Questions, answer-key reasons
and model transcripts are stored on Walrus through Morse.

**Status:** the contract is deployed and tested on testnet and mainnet. Three rounds have run end to end on testnet (two on
the retired v1 contract, and [one on v2](evidence/testnet-v2-round-2.md) that follows the entry guide as written),
and two small real-USDC rounds on mainnet, one public ([evidence/mainnet-round-1.md](evidence/mainnet-round-1.md)) and one private ([evidence/mainnet-private-round-1.md](evidence/mainnet-private-round-1.md)). In
[round 2](evidence/round-2.md) a panel of three setters sealed eight questions, three Gemini models answered live,
and the contract paid the 2 USDC prize to the one that scored 8/8. Anyone can check a round, from the command line
or in a browser, and the verifier refuses all 13 tampered examples in `examples/tampered/`. `PLAN.md` has the
full design; `docs/LIMITATIONS.md` says what is missing.

**Private rounds** run too. In [private round 1](evidence/private-round-1.md) the questions, the key and both
answer sheets stayed encrypted (ML-KEM-768) on Walrus. A three-member committee scored them and signed with
one-time Lamport signatures, and Arc checked the signatures and paid out: 0.7 USDC in, 0.7 USDC out. In
[private round 2](evidence/private-round-2.md) a Gemini model decrypted six hidden questions, answered live,
scored 5/6 and was paid 1.15 USDC, while its answers stayed encrypted. In
[private round 3](evidence/private-round-3.md) three Gemini models took the same kind of hidden exam:
gemini-3.5-flash and gemini-3-flash-preview tied at 5/6 and split the prize, and gemini-3.5-flash-lite scored 4/6.

## How Arc, Walrus and Morse fit together

Each does one job. **Arc** is the rulebook and the bank, **Walrus** is the filing cabinet, and **Morse** is how
files get into the cabinet.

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

**Morse puts files on Walrus.** Every upload goes through the Morse CLI (`morse entry add`), which stores the file
on Walrus, pays for storage in WAL from a Sui wallet, and returns the blob ID that Viva then records on Arc. Morse
also offers its own encryption (Seal). We tested it and chose not to rely on it for private rounds: it is not
quantum-safe, and the owner of a Morse entry can change who may read it later. So Viva encrypts files itself and
uses Morse only to store them (details in [`docs/API_NOTES.md`](docs/API_NOTES.md)).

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

## For judges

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
| Nobody can edit an answer, a score, a payout, a question or a transcript afterwards | `pnpm test` (`test/verify.test.ts`, `test/cheats.test.ts`), or the page's **Try to cheat** buttons | `REFUSED` with the named finding, for all 13 tampered examples and all 6 live edits (each tested on all three testnet rounds) |
| USDC in equals USDC out on every path | `pnpm contracts:test` | the 500-run fuzz test passes |
| An outage is never a pass | `pnpm test` (fixtures `rpc-down`, `walrus-down-no-copies`) | `CAN'T CERTIFY`, exit 2 |
| The contract can't be swapped | `verify` output | `contract code is the pinned build`; the contract has no owner, upgrade or pause |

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

Mainnet runs v2 of the contracts. v2 adds three fixes from a security review: every round phase is capped at 30
days, so a stalled round can always be cancelled and refunded; `SealedExam` rejects a token address with no code;
and `parseNumber` returns false on very long input instead of reverting. Hashes, scoring and payouts are the same as
v1. Both networks run v2, with the same code hashes on each.

The earlier v1 contracts are retired; their pins are in `src/retired/`. Testnet rounds 1-3 (and private rounds 1-3) ran on v1 (`SealedExam`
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

## Run the checks

You need Node 22 or later, [pnpm](https://pnpm.io) (`corepack enable`), git, and
[Foundry](https://getfoundry.sh) for the two contract commands. No keys, wallet or funds are needed.

```bash
pnpm install
pnpm lint
pnpm typecheck
pnpm test             # offline: no network, no secrets
pnpm build            # compiles the contract and checks src/abi.ts matches it
pnpm contracts:test   # Foundry tests, including a 500-run fuzz test that USDC in equals USDC out
pnpm guardrails       # live code is only reachable from live:, deploy: and the CLI
```

`pnpm build` and `pnpm contracts:test` download the forge-std test library on first run (pinned to a commit).

## Check a round yourself

No keys or funds needed. This reads Arc and Walrus, testnet or mainnet as the bundle names:

```bash
pnpm viva verify examples/round-2.bundle.json            # VERIFIED, exit 0
pnpm viva verify examples/tampered/edited-answer.json    # REFUSED, exit 1
pnpm viva export --round 1 --out mine.bundle.json        # make your own bundle from the chain
```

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
and sets a Content-Security-Policy that lets the page talk only to itself and each network's Arc RPC and Walrus aggregator
(`test/site-csp.test.ts` checks it covers every network the page reads).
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

The client only signs for chain 5042002 and refuses any other RPC.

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

- `PLAN.md`: the protocol, data formats and build order
- `docs/API_NOTES.md`: measured behaviour of Arc's RPC, Morse and the Walrus aggregator
- `docs/THREAT_MODEL.md`: who is trusted and what each key can do
- `docs/LIMITATIONS.md`: what is not handled
- `CLAUDE.md`: the repo's rules and required checks
