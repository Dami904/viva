# Mainnet round 1: first public round on Arc mainnet

11 December 2026, Arc mainnet (chain 5042), SealedExam v2 `0x4fea87fc854738f3f49f835ff38d4a86f093dea1`. Files on
Walrus mainnet through Morse. Run with `pnpm live:round-mainnet exams/demo/mainnet-smoke.json`, the same questions and
scripted entrants as testnet round 1, at a smaller scale: prize 0.1 USDC, stake 0.02, bond 0.02.

| Step | Who | Result | Transaction |
|---|---|---|---|
| Create | main (sponsor) | Round 1, prize 0.1 USDC, stake 0.02, bond 0.02 | [0x67aa1676…](https://explorer.arc.io/tx/0x67aa1676c01ea69e83585d74d710e18b78a0cce25fd4a57ef3815e83504d0e7e) |
| Seal | alice (setter) | Questions on Walrus as [`CP8N7snt…UheM`](https://aggregator.walrus-mainnet.walrus.space/v1/blobs/CP8N7sntSwNRwQA_RMbzC4nTEuMqaWiBM-YDKWCUheM) | [0x058669e5…](https://explorer.arc.io/tx/0x058669e516106fddc10400f93ea364e8c8e90082f613d948a22005aa6542691c) |
| Commit | e1 | Answers hidden | [0x1c0a053b…](https://explorer.arc.io/tx/0x1c0a053b2bc042844706e430f8edf6bcff3ed92d076b24742e4e28aec986302c) |
| Commit | e2 | Answers hidden | [0x2c54383b…](https://explorer.arc.io/tx/0x2c54383b27e86ae93b3a28028f9bd433a98d70df77eb0d103f5e0d5e016b9687) |
| Open key | alice | Reasons on Walrus as [`A5s4rwH3…x8`](https://aggregator.walrus-mainnet.walrus.space/v1/blobs/A5s4rwH3_CTUnkMGTLK2lrD80KSRUbASzxD50moyEx8) | [0xdbc1c1df…](https://explorer.arc.io/tx/0xdbc1c1df6bb5a413b859b92b8a987f61e2c374141303147a96e5bd18b67efd7e) |
| Open entry | e1 | Scored 3/3; transcript [`n68mV42T…no8`](https://aggregator.walrus-mainnet.walrus.space/v1/blobs/n68mV42TfuRW3jm5NENctUS28yNhAA3Yx2T2SHwOno8) | [0x5b4abcb0…](https://explorer.arc.io/tx/0x5b4abcb0418b9bd77e210427c496df575853f95469b057a88a045d8549b959d4) |
| Open entry | e2 | Scored 1/3; transcript [`avPxHiMi…A0k`](https://aggregator.walrus-mainnet.walrus.space/v1/blobs/avPxHiMiq8HoYMqHKq8nKLDhfONoyhc6cxnjTeFwA0k) | [0x5eea2939…](https://explorer.arc.io/tx/0x5eea2939348d5ce066a060bafc84bc2a5bad838d10a4eec964f41cfe9da36531) |
| Finalize | main | 1 winner | [0x37fc4245…](https://explorer.arc.io/tx/0x37fc42459a686acb72f92d2efa2a7ec1033c8b9c2e2c55d58d595707fcd8237b) |
| Claim | alice | 0.02 USDC (bond back) | [0x33f3b8f7…](https://explorer.arc.io/tx/0x33f3b8f7f8a04758725eeaf6213e4f6166fd95cc353a0a015d8659d4c37bb45d) |
| Claim | e1 | 0.12 USDC (prize + stake) | [0x1e68f05c…](https://explorer.arc.io/tx/0x1e68f05c812a1e201f6c50ba90ec1cd8e5daa868e6127bdb3ffb260b24abb734) |
| Claim | e2 | 0.02 USDC (stake back) | [0x70963b6a…](https://explorer.arc.io/tx/0x70963b6a063bd17c7989f8ae59755a25743f16fc56b664ae3ceea7051b42b1b2) |

**Money:** 0.16 USDC went in (prize 0.1, bond 0.02, two stakes 0.04) and 0.16 USDC came out. After the claims the
contract holds 0 USDC. The sponsor was owed nothing, as the prize had a winner. Gas for the whole round, including
funding the three wallets, came to about 0.05 USDC.

**Same blob IDs as testnet round 1.** A Walrus blob ID is derived from the bytes, and these are the same questions,
reasons and transcripts, so they get the same IDs on mainnet. They are separate copies, stored and paid for on
Walrus mainnet.

**What went wrong first.** The first attempt stopped at the seal step: Morse's only profile pointed at a testnet
publication, and nothing from Morse testnet exists on mainnet. No upload happened and no USDC moved beyond the
creation. A Morse mainnet profile with its own publication ("Viva", Sui object
[`0xcd97c8be…f48f`](https://suiscan.xyz/mainnet/object/0xcd97c8be54426248a891f7ef27788c63eaf46959802487e07f2ebb48d6b0f48f))
and `posts` collection fixed it, and the round was resumed with `--round 1` inside its assembly window. Uploads now
name Viva's own profile for their network, `viva-testnet` or `viva-mainnet`.

**Verifier:** `pnpm live:mainnet verify examples/mainnet-round-1.bundle.json` gives VERIFIED as of Arc block
35785663: keys match their seals, entries match their commitments, scores and payouts recompute, the contract code
is the pinned v2 build, the bundle equals the Arc record, and every stored file matches its hash.

**Storage extended.** The four files were first stored for 2 Walrus epochs (epochs 45 to 47, until about 29 Dec
2026; a mainnet epoch is 14 days). On 11 Dec 2026 all four were extended by 26 epochs in one Sui transaction,
[`HyU4kX5V…jEqxq`](https://suiscan.xyz/mainnet/tx/HyU4kX5VrKqyihfBaD1c4QoSFUmX7WpLUJ3MaqSjEqxq), for 0.762 WAL: they
now end at epoch 73, about 28 Dec 2027.
