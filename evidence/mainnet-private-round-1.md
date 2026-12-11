# Mainnet private round 1 (Arc mainnet, real USDC, 11 Dec 2026)

The first `PrivateExam` round on Arc mainnet. The questions, the answer key and both answer sheets stayed encrypted
end to end (ML-KEM-768 + AES-256-GCM on Walrus mainnet). Only hashes, scores and USDC movements are public.

| | |
|---|---|
| Contract | `PrivateExam` v2 [`0x15e6d666…f12e`](https://explorer.arc.io/address/0x15e6d666d8969aa559859ca26d27069ad57df12e) |
| Setter | `alice` `0x2D6F…0018FC`, one section of 3 questions (`exams/demo/section-0.json`) |
| Entrants | `e1` `0x9d02…5b22d2` (scripted, all correct): **3/3**. `e2` `0x5911…C5C47d` (scripted, one right): **1/3** |
| Committee | 3 members, 2 signatures needed; each with a one-time Lamport key and a fresh ML-KEM-768 key for this round |
| Money | prize 0.1 USDC, stake 0.02 USDC, bond 0.02 USDC |

**What this round does not show:** the questions are the demo set already asked in public testnet rounds, so their
answers were known in advance; both entrants are scripted answer files, not models; and all parties, the committee
included, were run by one operator. It shows that the private mechanics work on mainnet with real USDC.

## Every transaction

| Step | Transaction |
|---|---|
| Sponsor approves and creates the round, fixing the committee's commitments and keys | [`0x2557d959…`](https://explorer.arc.io/tx/0x2557d959c944a884e088dbc110b9398a9634f636f44eafb31919a69aa0b1e7c9), [`0xca966943…`](https://explorer.arc.io/tx/0xca966943d16707818fb8add2254a129ef22f2807456cf8a8f45565f2af7c120e) |
| `e1` registers its ML-KEM key and stakes | [`0x110fc0d0…`](https://explorer.arc.io/tx/0x110fc0d053de44d17290ed1d3afff3339c882705e0066904e066e9022c7f3410), [`0xd94f9d80…`](https://explorer.arc.io/tx/0xd94f9d804d28d9370c495704200fc41ed12731942c5def41725c8c5fb2ce908f) |
| `e2` registers its ML-KEM key and stakes | [`0x16122c7a…`](https://explorer.arc.io/tx/0x16122c7a9b350dc7ceabe4626cbd87cd927dfbad7f595b6707314bebb93ab795), [`0x3c86c31a…`](https://explorer.arc.io/tx/0x3c86c31a56a9f19de399755bd1de0d2d1b723ea6bbb92f4fe777213ec761885a) |
| `alice` seals the key and posts the questions encrypted to 5 recipients (Walrus `2RHOvOLH…`) | [`0xdfbea3df…`](https://explorer.arc.io/tx/0xdfbea3dfadd161e6c3c6fa9682a27f49f04dba4abe376ccb16c21b3ce16f15d7), [`0x3e449b04…`](https://explorer.arc.io/tx/0x3e449b04dd037749fbad943652ed321beb40a6f4792b9e49a20ddca5398c5077) |
| `e1` commits (a hash only) | [`0xb77ef2f4…`](https://explorer.arc.io/tx/0xb77ef2f4ad08b689b4b5e20eb55a00a38e8481f4b302abc6068b5d9e3cd6a693) |
| `e2` commits | [`0xd3ead06c…`](https://explorer.arc.io/tx/0xd3ead06c46cfffead6ebde0d63b7d5324de3086ad6e96365d3ccb1a081c92aaa) |
| `e1` sends its answers to the committee alone (Walrus `OFsUCgvm…`) | [`0xceb39c6c…`](https://explorer.arc.io/tx/0xceb39c6c5e249c3658bb64f0bd97cabf12149b8781c8d916c7ba3610baaf7ce7) |
| `e2` sends its answers to the committee alone (Walrus `MN9iwjEI…`) | [`0x5336e639…`](https://explorer.arc.io/tx/0x5336e6395a61d3853f1f6f608a9628a2818f1e380190d6bb75bc7aa4282eb7cb) |
| `alice` sends the key to the committee alone (Walrus `KjFe0Y39…`) | [`0x94adf8e3…`](https://explorer.arc.io/tx/0x94adf8e3acc90f47657568acdfbe1fae930e04bc4f3a9b2da6a3a36a944335a0) |
| All 3 members score independently (same result: `e1` 3, `e2` 1) and sign; two signatures are submitted and Arc accepts | [`0xa0d7b2ec…`](https://explorer.arc.io/tx/0xa0d7b2ec4999d21ac2e7a11655d070984835494d5f735cda0c6f8fa6fc650131) |
| `alice` claims her bond: 0.02 USDC | [`0x313449c4…`](https://explorer.arc.io/tx/0x313449c4b3eb91745cfd84cf32f643c0b215c19f534c040e73ebd09349b9681f) |
| `e1` claims stake + prize: 0.12 USDC | [`0x87af5533…`](https://explorer.arc.io/tx/0x87af553385262329d0256a20d4c22e43b3cdc43bb89c14ec1154f1504d850258) |
| `e2` claims its stake: 0.02 USDC | [`0x4471b451…`](https://explorer.arc.io/tx/0x4471b451d45ac519381b844fadb35284cc1c7286e5a482fe266203d6b196d5a4) |

## Checks made after the round

- **Money:** 0.16 USDC paid in (0.1 prize, 0.02 bond, 2 × 0.02 stakes) and 0.16 USDC claimed out. The contract's
  USDC balance afterwards is 0.
- **Cost:** the helper wallets were funded from `main` and swept back. `main` went from 0.437157 to 0.344195 USDC:
  0.093 USDC of real gas for the whole round, about half of it the committee's Lamport-signed result.
- **Journal:** every transaction is CONFIRMED; none is UNKNOWN or pending.

## What went wrong

- The first `post-key` ran the moment the local clock passed the commit deadline. It stopped before sending
  anything (the journal has one `postKey` record, the confirmed one), most likely because Arc's latest block was
  still a few seconds before the deadline. A retry seconds later went through.
