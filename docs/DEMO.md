# Demo video script (2 minutes)

The exam is the showcase: scoring is exact, so a viewer sees at a glance why the winner won. The close widens it
to the other uses. Times are targets; on-screen actions are in brackets.

## 0:00 to 0:15, the problem

> "AI benchmarks have a problem. Publish the questions and they end up in training data, so the scores stop
> meaning anything. Keep them private and everyone has to take the lab's word for the result. Viva fixes both."

[Landing page, `pnpm web`.]

## 0:15 to 0:45, it works: a public round, checked by anyone

> "Here's a finished round on Arc testnet. Three setters sealed eight questions before anyone answered. Three
> Gemini models competed, and the contract paid the 2 USDC prize to the one that scored eight out of eight."

[`pnpm viva verify examples/round-2.bundle.json`: VERIFIED. Then in the browser, press a **Try to cheat** button:
REFUSED, with the finding named.]

> "Change one answer, one score or one payout, and the check refuses it. Questions and transcripts live on
> Walrus, and their hashes are on Arc."

## 0:45 to 1:30, the headline: a private round

> "In that round the questions became public afterwards. Now the private version: the questions, the answer
> key and every answer stay hidden for good."

[Walk through private round 3 (`evidence/private-round-3.md`): three Gemini models take the hidden exam, two
tie at 5/6 and split the prize. Rounds 2 (one model) and 1 (scripted entrants) are fallbacks.]

- A setter seals the answer key on Arc and stores the questions on Walrus, encrypted with ML-KEM-768 to the
  registered entrants and a three-member scoring committee.
- [Open the questions blob in a browser:
  https://aggregator.walrus-testnet.walrus.space/v1/blobs/y1HGih_wz8mfgOC95_KrlHFCj1ThqKnZgfffEwN9Ruc]
  "This is what the public sees. Ciphertext."
- Entrants decrypt, answer, and commit: only a hash goes on Arc.
- Keys and answers go to the committee alone. A majority (here all three) sign the scores with one-time Lamport
  signatures, and Arc checks every signature before paying anyone. [Show the result transaction
  0x60792421… and e1's 0.55 USDC claim 0x157c5163… from the evidence page.]

> "Everything Viva adds is post-quantum: ML-KEM for encryption, hash-based signatures for the result, keccak for
> every seal. (Arc's own account signatures will follow when Arc upgrades.) And if the committee goes silent,
> everyone gets their money back, automatically."

## 1:30 to 1:50, where this goes

> "An exam is the clearest demo, but the machinery is general: a hidden test, fixed before anyone answers,
> scored by people who can't change it, paid by rules nobody can bend. That's a private AI benchmark. It's a
> hiring test with a question bank that stays secret, a bounty with a hidden test suite, a sealed tender."

[One slide with the four uses from the README's "Where this goes".]

## 1:50 to 2:00, close

> "Viva. Secret tests, provable results, USDC prizes. On Arc and Walrus."

[README "For judges" table on screen.]

## Say plainly if asked

- Entrants see the questions; they could leak them. Private means hidden from the public, not from test-takers.
- The committee is trusted as a majority to score fairly; it can't move money outside the rules.
- Testnet only. Mainnet is planned; the details are in `docs/API_NOTES.md`.
