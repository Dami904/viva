# Round 1: first end-to-end run

9 December 2026, Arc testnet, contract `0x53ba2e55b62f5f2a17eb0c329b745b9ea01f12e3`.
Run with `pnpm live:round exams/demo/smoke.json`. One setter, three questions, two scripted entrants.

| Step | Who | Result | Transaction |
|---|---|---|---|
| Create | main (sponsor) | Round 1, prize 1 USDC, stake 0.1, bond 0.2 | [0x45bd5d3d…](https://explorer.testnet.arc.io/tx/0x45bd5d3d2cd525a419d8233d53c3903e625ee248aa1aa0e57ceb49658ea1493d) |
| Seal | alice (setter) | Questions on Walrus as [`CP8N7snt…UheM`](https://aggregator.walrus-testnet.walrus.space/v1/blobs/CP8N7sntSwNRwQA_RMbzC4nTEuMqaWiBM-YDKWCUheM) | [0x086f4ed7…](https://explorer.testnet.arc.io/tx/0x086f4ed777296b77d26b2031ba788779457e2ee27b062f68158c63cceda58ee9) |
| Commit | e1 | Answers hidden | [0xb29aaf7f…](https://explorer.testnet.arc.io/tx/0xb29aaf7febe2735c6554e6f53cddc045e624c08fa268c06edeb0c2949475b581) |
| Commit | e2 | Answers hidden | [0x42fe0b0d…](https://explorer.testnet.arc.io/tx/0x42fe0b0d8d21142674e150ef0ff9ea0d18ed6cb155d6753c7f20b4455011f161) |
| Open key | alice | Reasons on Walrus as [`A5s4rwH3…x8`](https://aggregator.walrus-testnet.walrus.space/v1/blobs/A5s4rwH3_CTUnkMGTLK2lrD80KSRUbASzxD50moyEx8) | [0xe66db689…](https://explorer.testnet.arc.io/tx/0xe66db689b66bee134be07b8d16ee4f93994ec84d3f9601021815dfb5fb502922) |
| Open entry | e1 | Scored 3/3; transcript [`n68mV42T…no8`](https://aggregator.walrus-testnet.walrus.space/v1/blobs/n68mV42TfuRW3jm5NENctUS28yNhAA3Yx2T2SHwOno8) | [0x6e5b9e73…](https://explorer.testnet.arc.io/tx/0x6e5b9e7375d985a7e2b2c11bed95944c9f26f8dbf9624f08a85f394f2b7af116) |
| Open entry | e2 | Scored 1/3; transcript [`avPxHiMi…A0k`](https://aggregator.walrus-testnet.walrus.space/v1/blobs/avPxHiMiq8HoYMqHKq8nKLDhfONoyhc6cxnjTeFwA0k) | [0x1633215b…](https://explorer.testnet.arc.io/tx/0x1633215b8b17ec7d4c9a0a210357116507f5de2c13ea0d84e3fe0ba17a5245a5) |
| Finalize | main | 1 winner | [0x39bbe2b9…](https://explorer.testnet.arc.io/tx/0x39bbe2b9e1cbd3b959b900b26b08d012555aa8bc0286e87126f28e1513c02e99) |
| Claim | alice | 0.2 USDC (bond back) | [0x12de9b0d…](https://explorer.testnet.arc.io/tx/0x12de9b0d4dcde61e96f92816c06a8d41c3cf2e05c07e5953a9c3086b9615f44a) |
| Claim | e1 | 1.1 USDC (prize + stake) | [0xd84a3549…](https://explorer.testnet.arc.io/tx/0xd84a354982ed24e526861b07b07aa4b00815a7c92b6a6bd6846337691454407c) |
| Claim | e2 | 0.1 USDC (stake back) | [0xd86062ad…](https://explorer.testnet.arc.io/tx/0xd86062ad7666f7f7294041450123884b8be7424c8a205e805fbbc51c2308f7dd) |

**Money:** 1.4 USDC went in (prize 1, bond 0.2, two stakes 0.2) and 1.4 USDC came out. The sponsor was owed
nothing, as the prize had a winner.

**e2's answers** (from its transcript on Walrus): it wrote `a) ETH` for the multiple-choice question. Canonical
form refuses characters outside `a-z 0-9 . -` rather than guess, so the `)` turned that answer into a blank, which
scores 0. It also gave 18 decimals instead of 6. Its chain ID answer was right, so it scored 1.

**Not shown by this run:** a panel of more than one setter, an unopened key, a non-revealing entrant, a model
solver, or the verifier. Those come with the full demo round.
