# Limitations

What this project does not do, stated plainly.

## By design

- **A setter knows the answers to their own section.** They could enter from a second wallet. A panel of
  setters limits one setter's knowledge to their own section, so a setter's second wallet only has an edge on
  that part of the exam. If it does win, it shares the prize with any other top scorers, along with stakes forfeited
  by entrants who didn't reveal and the bonds of setters who didn't open their key. The verifier does not yet flag entrants funded by a panel member (that needs USDC transfer
  history, which it doesn't read). A solo round keeps the full limit.
  Setters who collude defeat the panel.
- **No proof of which model answered.** The model name in a transcript is self-declared. An entrant can use
  several models or a person. The exam measures the entry.
- **In `SealedExam` rounds, questions are public and single-use.** That is a one-shot exam, not a reusable private benchmark. `PrivateExam` rounds keep them hidden (below).
- **Only exact strings and numbers can be scored.** Up to 32 bytes from `a-z 0-9 . -`, or a decimal with up to
  18 integer and 9 fractional digits. No free text.
- **A sealed key can still be wrong.** The contract pays by the key as sealed. Reasons are sealed up front and
  published, and the verifier flags questions where most entrants agree against the key, but nothing overrides
  the key.
- **Sybil entries.** One person can enter from many addresses. Each needs a stake. A private round takes at
  most 64 entrants, so someone willing to put up 64 stakes can fill it and keep everyone else out. Their stakes
  are refunded or forfeited by the normal rules; nothing is lost, but the round is wasted.
- **Up to 64 questions and 8 sections per round.**

## Not built yet

- The web page is a static build with no hosting of its own; whoever serves it could serve different code. To
  rule that out, build it yourself (`pnpm web`) or use `pnpm viva verify`.
- The page's "Open rounds" list reads only the 10 most recent `SealedExam` rounds on each network (an older round
  still open isn't listed; when nothing is, the page says it looked at the latest 10), not `PrivateExam` rounds. It reads one public
  RPC per network and tries again only on its one-minute refresh; a network it can't read is named, never shown as
  having nothing open. Its "fund with" amount is the stake plus a gas reserve measured on testnet at 25 gwei.
- The verifier checks one bundle at a time. Its two notes that read beyond the round are narrow:
  - **USDC from a setter to an entrant** looks only for direct ERC-20 `Transfer` logs from a setter's address to an
    entrant's, between the round's creation and the bundle's block. Money sent through a third wallet, by another
    token, or off-chain isn't seen. Whether a plain native-value transfer on Arc also emits that log was not measured.
  - **Reused questions** compares prompt text, ignoring case and spacing, with the same contract's 50 most recent
    earlier rounds. Reworded questions, and rounds on another contract or network, aren't compared.
  - Either check that can't read Arc or Walrus says so in a note. Neither ever changes the verdict, and neither can
    hold it back: past 20 seconds the verdict is given with a note that the checks didn't finish. After three
    unavailable files in a row the rest aren't fetched, and an earlier questions file over 1 MB isn't read; both
    count as unread in the note.
  - The RPC the verifier reads could hide these notes by leaving logs out, as it could the record itself.
- The verifier assumes each claim emits exactly one `Claimed` log for an account whose claimed flags it sets. That
  holds for the deployed contract and round 1; if it ever didn't, the result would be a false CAN'T CERTIFY, never
  a false VERIFIED.
- Reading a round scans its logs 5,000 blocks at a time, up to 20,000 queries, one after another, with no overall
  deadline. A round many months old takes a long time to export or verify.
- The verifier trusts the Arc RPC it reads. A lying RPC could make a forged bundle look VERIFIED. Point
  `ARC_RPC` at a node you trust to rule that out.
- `seal` and `enter` can be run again after any failure: they reuse the saved salt (and, for an entry, the saved
  answers without solving again), and send nothing if the chain already has the seal or commitment.
  `pnpm live:round <config> --round N` resumes a whole round the same way.
- Gemini is the only model solver. Answers aren't reproducible: newer Gemini models ignore `temperature`, so the
  transcript on Walrus is the only record of what the model said. A question the model declines (a safety or
  recitation stop) is committed as a blank with the reason in the transcript; any other missing answer fails the
  entry before anything is saved, and `enter` can be run again.
- One wallet can have one undecided transaction at a time. After a timeout, nothing more can be sent from that
  wallet until `pnpm viva reconcile` settles it, which for a transaction that was never mined takes at least
  three minutes.
- A transaction that was signed but never reached the network stays UNKNOWN: its nonce is free and no receipt
  will ever come. `pnpm viva rebroadcast <id>` re-sends the same signed bytes; `pnpm viva abandon <id> <reason>`
  marks it FAILED once it is over three minutes old and has no receipt. If its nonce is still free it could
  still be mined, so abandoning then needs `--could-still-mine`: a human decision, because a new transaction
  from that wallet could run as well (for a deployment, a second contract).
- The journal's lock file narrows, but does not fully remove, the chance of two processes writing at once after
  one of them has stalled for over 30 seconds.
- The journal is a local file (`private/journal.json`). Losing it loses the record of undecided transactions,
  not any funds.
- Contract source is verified on Sourcify, which the Arc explorers (Blockscout) read; a reviewer can also rebuild it
  with the pinned compiler settings and compare code hashes.
- No external audit of the contract.

## Private rounds (`PrivateExam`)

A private round keeps the questions, the answer key and the answers off the public record. The trade-offs:

- **The scoring committee sees everything.** It decrypts the key and every answer, scores them, and a strict
  majority signs the scores. Arc checks the signatures, not the scoring. A colluding majority could mis-score or
  leak the content afterwards. It cannot send USDC anywhere the rules don't name, and if it never signs, the round
  is cancelled and everyone is refunded in full.
- **Entrants see the questions.** They must, to answer. Any of them can leak them; stakes don't stop that.
- **Scores are public.** Each entrant's total is on Arc, so a result shows who scored what, not what was asked.
- **A setter can hand a bad copy to one entrant.** Every entrant gets the same ciphertext body, but each has their
  own wrapped key. A setter could wrap a wrong key for one entrant; the entrant can't prove it on-chain. The
  committee can see it (it holds the questions too) and the verifier's auditor mode will flag it.
- **A committee member's key is one-time.** Signing two different results with it would let anyone forge it. The
  signing tool refuses a second digest, but a member who bypasses the tool weakens only their own key, and a
  majority is still needed.
- **What is post-quantum and what isn't.** Questions and openings are encrypted with ML-KEM-768 and AES-256-GCM.
  Results are signed with Lamport signatures over keccak256. Seals and commitments are keccak256. All of these are
  believed to resist quantum computers. Not yet: the outer Morse/Seal layer (BLS12-381 pairings; optional) and
  every Arc account's signature (secp256k1 ECDSA, until Arc's post-quantum accounts arrive). If ECDSA fell, an
  attacker could act as a party (claim their USDC), but could not read sealed content or forge a result.
- **A registrant with an unusable key is left out.** Arc checks only that a key is 1184 bytes. If it isn't a
  valid ML-KEM key, setters leave that registrant off the questions (so one bad registration can't stop a round),
  and they can't take part, though their stake is still refunded or forfeited by the normal rules.
- **If every key is refused, everyone who opened ties.** All scores are 0 and the openers split the prize plus the
  forfeited bonds. Entrants who did their part are paid; the setters who didn't lose their bonds.
- **The reasons aren't sealed.** The key seal covers the answer key, not the setter's explanations, which travel
  in the key opening and can be anything.
- **A poster can split the committee.** Each member gets their own wrapped copy of a key or opening. A setter or
  entrant can make the copy unopenable for some members only. Those members refuse it, the rest accept, so they
  compute different results, and with no majority on one digest the round is cancelled and everyone refunded. Funds
  are safe; the round is lost. (A member's `score` output lists every refusal, so a split shows up when members
  compare notes.)
- **A member's card is for one round.** Its signing key signs one result, ever. A sponsor who reuses an old card
  in a new round gets a member who can't sign there (or can't sign the old one). Members make a new card per round.
- **The committee majority is trusted with the result.** It could mark every opening refused, sending all stakes
  to the sponsor. Arc only checks that a majority signed.
- **Encrypted files are public on Walrus.** Anyone can keep a copy. Their secrecy rests on ML-KEM and AES; if
  those were ever broken, every stored round could be read.

## Environment

- **Mostly testnet.** Most rounds run on Arc testnet and Walrus testnet, which is wiped periodically and whose
  storage expires; their scores and payouts stay verifiable from Arc, the stored content does not. Mainnet rounds
  store on Walrus mainnet for as many epochs as were paid for (`VIVA_EPOCHS`, extendable).
- **Account security follows Arc.** The protocol itself relies only on keccak256, but wallets sign with
  today's elliptic-curve signatures until Arc's post-quantum accounts arrive.
- **Phase lengths are set by the sponsor.** Very short phases can leave honest parties no time to act. The
  contract enforces no minimum; the verifier will warn.

## Mainnet

The code runs on Arc and Walrus mainnet (`src/network.ts`), both contracts are deployed there (README, Deployed), and
one small public round and one small private round have run end to end (`evidence/mainnet-round-1.md`,
`evidence/mainnet-private-round-1.md`), with demo questions, scripted entrants and one person in every role. And:

- **No outside audit.** The contracts have been reviewed, mutation-tested (every guard caught) and fuzzed, but not
  audited by a third party. Keep prizes small until they are.
- **Lookups by round number read the current contract.** `viva status`, `viva export`, `viva private status`
  and the live site's "read a round" all read the v2 contracts. Rounds that ran on the retired v1 contracts (public
  testnet rounds 1-2, private rounds 1-3) are kept as records in `evidence/`, and rounds 1-2 as bundles in `examples/round-N.bundle.json`. Rounds on
  the current testnet contract are kept as `examples/testnet-v2-round-N.bundle.json`; `viva verify` and the live site
  still verify those bundles, each against its retired deployment's pinned build.
- **The Morse round archive is curated by one key.** Only Viva's publication owner (and any PublisherCap it issues)
  can add or revise entries, so the archive can leave rounds out. It can't make a false round pass: the site checks
  every archived bundle against Arc and Walrus. The site trusts the Walrus aggregator to serve the archived bytes and
  Sui GraphQL to list the entries honestly; an outage of either shows as "could not read the archive", not as
  "no rounds". The site reads at most 200 archive entries.
- **The live site trusts a bundle's chainId to pick the network.** A bundle that names the wrong chain is checked
  against that chain and refused, never passed; but reading a round by number needs you to pick the network.
- **Independent roles are your job.** Nothing stops one person from holding every committee seat. On testnet one
  machine played every role; on mainnet the committee should be separate people on separate machines.
- **Only the deploy asks for confirmation.** `pnpm live:mainnet <command>` runs any CLI command (funding wallets,
  creating rounds, entering, claiming) with real USDC and no extra prompt.
- **Morse setup is by hand, per machine.** Uploads name the profile `viva-testnet` or `viva-mainnet`; a machine
  without that profile, or whose profile has no publication and `posts` collection, fails every upload (safely: the
  attempt stays on record as pending and nothing is indexed). The upload relay that avoids direct-upload failures on
  mainnet is a setting on that profile, not something Viva passes.
- **Helper wallets keep their gas money.** Funding a setter or entrant sends it USDC from `main`; what's left after a
  round stays there until `wallet sweep <name>` sends it back. A swept wallet needs funding again before it can claim
  from a round it's still owed money in.
- **Storage lifetime is a choice.** `VIVA_EPOCHS` must be set on mainnet; blobs disappear after their epochs end,
  and `restore` can put them back from saved copies.
