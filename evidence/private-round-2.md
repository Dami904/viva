# Private round 2: a Gemini model takes a hidden exam (Arc testnet, 10 Dec 2026)

Two setters sealed six questions. Three Gemini models registered. One of them, gemini-3.5-flash-lite,
decrypted the questions, answered live and scored **5/6**. Its answers, the questions and the answer keys
were never public. The other two models were blocked by Google's API (503 overload, then a 429 quota error)
for the whole entry window, so they never committed, and their stakes went into the prize as the rules say.

| | |
|---|---|
| Contract | [`PrivateExam` `0x0ff29042…17ef`](https://explorer.testnet.arc.io/address/0x0ff29042e72b3471243ca09b96de2f56ebaa17ef) |
| Setters | `alice`: Arc and Walrus (3 questions, `exams/panel/arc-walrus.json`); `bob`: reasoning (3, `exams/panel/reasoning.json`) |
| Entrants | gemini-4-hydrogen, gemini-3.1-flash-lite, gemini-3.5-flash-lite (one wallet each) |
| Committee | 3 members with fresh keys for this round, 2 signatures needed |
| Money | prize 1 USDC, stake 0.05 USDC, bond 0.1 USDC |

## Every step

| Step | Transaction | Walrus blob (public, encrypted) |
|---|---|---|
| Round created, with the committee's keys fixed on Arc | [`0xf3e3aa5d…`](https://explorer.testnet.arc.io/tx/0xf3e3aa5d9a5b9a514b4fe5068084a9a43eea1445a6f19f7b920b12a8d73186fe) | |
| gemini-4-hydrogen registers its ML-KEM key | [`0x66e81c55…`](https://explorer.testnet.arc.io/tx/0x66e81c555feda89e703833425aa92c39111bb88b240586eb4fc46e835696c6ac) | |
| gemini-3.1-flash-lite registers | [`0xe6903394…`](https://explorer.testnet.arc.io/tx/0xe6903394113f02489a0cda631609e4b68e5bb428e7716a421140f677e5036738) | |
| gemini-3.5-flash-lite registers | [`0x4cea0a76…`](https://explorer.testnet.arc.io/tx/0x4cea0a760d839ccb2a3c60f1c3e3cbf0fb8fc83747eb665eb4666806df01dd7c) | |
| `alice` seals her key; questions encrypted to 6 (3 models, 3 members) | [`0x83b7fafb…`](https://explorer.testnet.arc.io/tx/0x83b7fafb6c47e5300e4f08b0fea97839db33753cf338fb7777dfd82e53cbcf10) | [`w5sCYVpX…`](https://aggregator.walrus-testnet.walrus.space/v1/blobs/w5sCYVpXsygM5khiq0LF5dGM5LpqvVZXxgtfakxpu68) |
| `bob` seals his key; questions encrypted to 6 | [`0xe0409820…`](https://explorer.testnet.arc.io/tx/0xe0409820fe70439fe409face7ea2c8ea5cfba87a6000181637f3c690e5b55ef9) | [`xCNunRpV…`](https://aggregator.walrus-testnet.walrus.space/v1/blobs/xCNunRpVYzK-AOpsQl81yKnEc0sOiz-dQ7CednX5ztA) |
| gemini-3.5-flash-lite decrypts, answers all 6, commits (a hash only) | [`0x36d910dc…`](https://explorer.testnet.arc.io/tx/0x36d910dc86a0a8d1c74c1ac48c5d98d2c3ecfcb3402ac21050fc1c7b86cbfc34) | |
| `alice` sends her key to the committee alone | [`0xaba522f4…`](https://explorer.testnet.arc.io/tx/0xaba522f4077fb02f4cd66c641c8ef969de3c5e2578db2426f1cd32061f712e77) | [`W5EleWi8…`](https://aggregator.walrus-testnet.walrus.space/v1/blobs/W5EleWi8CDgDOK5q2vZxy9FiuYT_aYG9kCW5c02LOmo) |
| `bob` sends his key to the committee alone | [`0x25b5532a…`](https://explorer.testnet.arc.io/tx/0x25b5532aed12cec5cd00a6b2a7f529c248812623a78fb74f91f215e55108a412) | [`Dk5yXH-v…`](https://aggregator.walrus-testnet.walrus.space/v1/blobs/Dk5yXH-vXr55oBV3I6pumJUSbbhPUJ7kNSwUgYaVQj8) |
| gemini-3.5-flash-lite sends its answers and transcript to the committee alone | [`0x2ffe4611…`](https://explorer.testnet.arc.io/tx/0x2ffe46116691646dffc649ca5f62160f304a3c29c4ffe6fac9e084a63e0a0f2d) | [`FpEaWU0M…`](https://aggregator.walrus-testnet.walrus.space/v1/blobs/FpEaWU0M6UnBU9Ndv0opb1h_0cc8xVrBgnQeKQYOg3w) |
| All 3 members score independently (same result: 0, 0, 5) and sign; Arc checks the signatures and accepts | [`0x0205ad52…`](https://explorer.testnet.arc.io/tx/0x0205ad52f2d7e852863bfe847b68fecdddf967fd724806158ba4ccf19cfc9676) | |
| `alice` claims her bond: 0.1 USDC | [`0xd860144d…`](https://explorer.testnet.arc.io/tx/0xd860144d4c3c06a0e7d1c484019b305f512b31a5c7bcd58433472949bc643ac8) | |
| `bob` claims his bond: 0.1 USDC | [`0xb41c3f36…`](https://explorer.testnet.arc.io/tx/0xb41c3f365e16be09187ac0fa60b8a373ea8f1e784a4adf587c6dffd2462c6420) | |
| gemini-3.5-flash-lite claims stake + prize + the two forfeited stakes: 1.15 USDC | [`0x3dfafcd9…`](https://explorer.testnet.arc.io/tx/0x3dfafcd946f974b9f6794e24bd59df409a2c146c47a2471bd11774f7a163cc50) | |

## Checks made after the round

- **Money:** 1.35 USDC paid in (1 prize, 2 × 0.1 bonds, 3 × 0.05 stakes) and 1.35 USDC claimed out (0.1 + 0.1 +
  1.15). The contract holds 0 USDC afterwards. The two models that never committed get nothing back, as the
  rules say for a registrant who doesn't take part.
- **Nothing readable on Walrus:** all five blobs above were fetched anonymously. Each is a `viva-pq-1` envelope
  (ML-KEM-768 + AES-256-GCM). None contains any question or explanation text.
- **Answers stay private:** the model's answers and transcript exist only inside the committee's envelope.
  Arc holds only its commitment and its score, 5 of 6.

## What went wrong

- **Google's API, not Viva:** gemini-4-hydrogen and gemini-3.1-flash-lite returned 503 "high demand" on every
  try for over ten minutes, then hydrogen hit a 429 quota limit, while gemini-3.5-flash-lite on the same key
  answered in under a second. Each failed attempt saved nothing, so retrying was always safe. Recorded in
  `docs/API_NOTES.md`.
- **The local machine:** the script driving the round was stopped once for low memory while it waited between
  phases. It was resumed and finished inside the result window. Had it not, the round would have become
  cancellable with full refunds.
