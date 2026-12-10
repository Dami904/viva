# Private round 1 (Arc testnet, 9 Dec 2026)

The first live `PrivateExam` round. The questions, the answer key and both answer sheets stayed encrypted
end to end. Only hashes, scores and USDC movements are public.

| | |
|---|---|
| Contract | [`PrivateExam` `0x0ff29042…17ef`](https://explorer.testnet.arc.io/address/0x0ff29042e72b3471243ca09b96de2f56ebaa17ef), deployed in [`0xd831df42…`](https://explorer.testnet.arc.io/tx/0xd831df42a83992bcde24621472ecc113b3350c6f1ee13e828d84bc6e43a6876a) |
| Setter | `alice`, one section of 3 questions (`exams/demo/section-0.json`) |
| Entrants | `e1` (scripted, all correct) and `e2` (scripted, one right) |
| Committee | 3 members, 2 signatures needed; each with a one-time Lamport key and a fresh ML-KEM-768 key for this round |
| Money | prize 0.5 USDC, stake 0.05 USDC, bond 0.1 USDC |

## What happened, with every transaction

| Step | Transaction | Walrus blob (public, encrypted) |
|---|---|---|
| Sponsor creates the round, fixing the committee's signing commitments and encryption keys on Arc | [`0xd7731a21…`](https://explorer.testnet.arc.io/tx/0xd7731a213053841cdfe7571df60a7ae2623bff349bf8d41a63299f02605b0e27) | |
| `e1` registers its ML-KEM key and stakes | [`0x1832786c…`](https://explorer.testnet.arc.io/tx/0x1832786c905b5da9d17e99be10600e96009f420ac91e55618dd1e28ea485c0a1) | |
| `e2` registers its ML-KEM key and stakes | [`0xa203334d…`](https://explorer.testnet.arc.io/tx/0xa203334d3c3953bf4cfe4ccb93d3d1cb592b8dc932f5e51ac9f8f8f1197b73b6) | |
| `alice` seals the key and posts the questions, encrypted to 5 recipients (2 entrants, 3 members) | [`0x0308a9ec…`](https://explorer.testnet.arc.io/tx/0x0308a9ec62d0e574b801947668d8ce7cbd1502e34a9392f1ebfff753a71e79b3) | [`y1HGih_w…`](https://aggregator.walrus-testnet.walrus.space/v1/blobs/y1HGih_wz8mfgOC95_KrlHFCj1ThqKnZgfffEwN9Ruc) |
| `e1` decrypts, answers, commits (a hash only) | [`0x1a9e9b3c…`](https://explorer.testnet.arc.io/tx/0x1a9e9b3c2bc843123b466875d6222755e437167763bb9afad5d6fac2928d3c74) | |
| `e2` decrypts, answers, commits | [`0x71abe9c0…`](https://explorer.testnet.arc.io/tx/0x71abe9c0b5d80df2b5e7de95102f8a2d8c61c5ed7d29e3772c9d2c14a67cf6e5) | |
| `alice` sends the key to the committee alone | [`0x489fb6c2…`](https://explorer.testnet.arc.io/tx/0x489fb6c2aa235896110105102bda5ada0a58f13936ff96afd7ef6efe9532ce02) | [`l5iqd0lc…`](https://aggregator.walrus-testnet.walrus.space/v1/blobs/l5iqd0lcFsua9Wq6W3o7YKwIoySEZJsX91UAJwk7Pnw) |
| `e1` sends its answers to the committee alone | [`0x80f783f2…`](https://explorer.testnet.arc.io/tx/0x80f783f2022e4504cf6a37b749b07a57ba9ecf310bfbb2f7aa3675ecb5310453) | [`QZ_yIRia…`](https://aggregator.walrus-testnet.walrus.space/v1/blobs/QZ_yIRiaB6cvBhaLOorCuiSsxI6C0oD5UpLLPzO3bwg) |
| `e2` sends its answers to the committee alone | [`0xb42bf3f7…`](https://explorer.testnet.arc.io/tx/0xb42bf3f7391c732b13c8f7a0b768772ff2284f6dbeda41e143d43cbb5528af47) | [`AytQ8c2o…`](https://aggregator.walrus-testnet.walrus.space/v1/blobs/AytQ8c2oLV6ZwL-P6UMAnpl2MgOauOkod5c9lHMPBqU) |
| All 3 members score independently (same result: `e1` 3, `e2` 1) and sign once; Arc checks the signatures and accepts | [`0x60792421…`](https://explorer.testnet.arc.io/tx/0x607924211dc719bc6cd8abbc75f37b6293887a9ebd78fb23979fbf244216da57) | |
| `alice` claims her bond back (her key was accepted): 0.1 USDC | [`0x8793c154…`](https://explorer.testnet.arc.io/tx/0x8793c1547084499f9710a7f1e6240033f3f62f907e3d1a9a6647dec8348b8040) | |
| `e1` claims stake + prize: 0.55 USDC | [`0x157c5163…`](https://explorer.testnet.arc.io/tx/0x157c51637aa8b18cc9ac1ac258b23d095663ca61d889c688761e3c2b84d1ec82) | |
| `e2` claims its stake: 0.05 USDC | [`0x3f787ce2…`](https://explorer.testnet.arc.io/tx/0x3f787ce2435d64e9e6b90a57276431d99021bef685dbfb11160d8e3d1ebdbd9c) | |

## Checks made after the round

- **Money:** 0.7 USDC paid in (0.5 prize, 0.1 bond, 2 × 0.05 stakes) and 0.7 USDC claimed out. The contract
  holds 0 USDC afterwards.
- **Nothing readable on Walrus:** each of the four blobs above was fetched anonymously from the public aggregator.
  Each is a `viva-pq-1` envelope (ML-KEM-768 + AES-256-GCM). None contains a question, an explanation or an
  answer. The only readable field is `context`, which names the chain, contract, round and slot the envelope is
  bound to.
- **Same result from every member:** each member decrypted the key and both openings on their own and checked
  them against the seal and commitments on Arc. All three got the same digest, which is what lets their
  signatures combine.

## What went wrong, and what it showed

- The script that drove the round treated one failed clock read as "deadline passed" and tried to post the
  key early. The contract refused it before anything was signed or sent. The client now names the
  contract's error (`WrongPhase()`), and the driver retries a failed read instead.
- Morse returned a blob ID for `e2`'s first opening that never became readable on Walrus. The client's
  read-back check refused it, so the bad ID never reached Arc. A retry stored it fine. This is recorded in
  `docs/API_NOTES.md`.
