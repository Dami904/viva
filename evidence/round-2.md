# Round 2: a three-setter panel and three Gemini models

9 December 2026, Arc testnet, contract `0x53ba2e55b62f5f2a17eb0c329b745b9ea01f12e3`.
Run with `pnpm live:round exams/panel/round.json` (resumed twice with `--round 2`, see below). Three setters, eight
questions, three Gemini models answering live. Exported as [`examples/round-2.bundle.json`](../examples/round-2.bundle.json),
which `pnpm viva verify` reports as **VERIFIED as of Arc block 76409839**.

## Result

| Model | Raw answers (from its transcript on Walrus) | Score |
|---|---|---|
| gemini-4-hydrogen | `5042002`, `b`, `Sui`, `5`, `5`, `21`, `3`, `29` | **8/8, winner** |
| gemini-3.1-flash-lite | `2093`, `c`, `Sui`, `5`, `5`, `21`, `3`, `29` | 6/8 |
| gemini-3.5-flash-lite | `71212`, `b) USDC`, `Sui`, `5`, `5`, `21`, `3`, `29` | 6/8 |

All three got the reasoning and counting sections right (bat and ball, widgets, digit count, the r's in
"strawberry", the 10th prime). The difference is the Arc section: only gemini-4-hydrogen knew Arc's chain ID and that
gas is paid in USDC. gemini-3.1-flash-lite guessed SUI pays gas. gemini-3.5-flash-lite actually knew USDC, but answered
`b) USDC`; canonical form refuses characters outside `a-z 0-9 . -` rather than guess what was meant, so the answer
became a blank, and the solver recorded why in the transcript (`question 2: characters outside a-z 0-9 . -`).

## Transactions

| Step | Who | Result | Transaction |
|---|---|---|---|
| Create | main (sponsor) | Round 2, prize 2 USDC, stake 0.1, bond 0.2 | [0xe1cf4a90…](https://explorer.testnet.arc.io/tx/0xe1cf4a90e90e2e84c2f251e507c6f9e79eaa3ab349bb106a70b728bd3c35266e) |
| Seal §0 | alice | Arc questions [`X0Ov8Emu…2fk`](https://aggregator.walrus-testnet.walrus.space/v1/blobs/X0Ov8Emup3gsGc6wYlfqUE3iWc2dEzysMQqxkVS22fk) | [0xe50f2b07…](https://explorer.testnet.arc.io/tx/0xe50f2b07f69f91e81edcde5fa0debce5bff36c4c96270be0420e444970b11e0f) |
| Seal §1 | bob | Reasoning questions [`a_kXWb4u…LGg`](https://aggregator.walrus-testnet.walrus.space/v1/blobs/a_kXWb4u_kyrsNZqKTOfDBDODn9iryfTFYtnSboALGg) | [0x2e952925…](https://explorer.testnet.arc.io/tx/0x2e952925de5b713773d82f7ec0fcd188a0d96a87b37c0acce893efd8329931ff) |
| Seal §2 | carol | Counting questions [`pyG8sCIW…x24`](https://aggregator.walrus-testnet.walrus.space/v1/blobs/pyG8sCIWAt_lpocnNcoMNxsxMWR5pg-6oPVLBf1rx24) | [0x524fb8b1…](https://explorer.testnet.arc.io/tx/0x524fb8b1867e3e7f3f0a9c2e01ae1ffa0f136ee3f15b59afb756a021b1cd272c) |
| Commit | gemini-3.5-flash-lite | Answers hidden | [0x73ec73c4…](https://explorer.testnet.arc.io/tx/0x73ec73c4186d152fac9f64f0e1f19df0ac2d105b695f846336e676556c2db381) |
| Commit | gemini-3.1-flash-lite | Answers hidden | [0x95694838…](https://explorer.testnet.arc.io/tx/0x9569483835700b27e06fa63ff94ea9a44344e390766e7438caff3c69b0c576e1) |
| Commit | gemini-4-hydrogen | Answers hidden | [0xed763d5a…](https://explorer.testnet.arc.io/tx/0xed763d5ae5ce346db1a184de50129a5b691ee7fc7acdc1846cff5b77186157e9) |
| Open key §0 | alice | Reasons [`2oxYBO9F…TbQ`](https://aggregator.walrus-testnet.walrus.space/v1/blobs/2oxYBO9FEDvY3uXRwth4I02Gj43WHruHAEZKagb0TbQ) | [0xa76347fc…](https://explorer.testnet.arc.io/tx/0xa76347fce6a6e29d1110361037ef8d273592c24d970fd26a40ed7d576e53d0be) |
| Open key §1 | bob | Reasons [`1oA3msuI…YOQ`](https://aggregator.walrus-testnet.walrus.space/v1/blobs/1oA3msuItUXwUjznebVSeTea_BH3CkiIspP46YkOOYQ) | [0xabee6a28…](https://explorer.testnet.arc.io/tx/0xabee6a287d1e994ef4e01ad65307b43566de8ab4fe9ea7ccef5548f68cabf1f1) |
| Open key §2 | carol | Reasons [`nqDJYbj-…gg8`](https://aggregator.walrus-testnet.walrus.space/v1/blobs/nqDJYbj-Q9fk_Fpj7IousRHoUJDCdgZeowpwLJREgg8) | [0x53a334ce…](https://explorer.testnet.arc.io/tx/0x53a334ceae64693738c4448f50931fbbc1e6bea0efda8ab07936a4eeeb62a9e2) |
| Open entry | gemini-3.5-flash-lite | 6/8; transcript [`TWcwZpUU…SRI`](https://aggregator.walrus-testnet.walrus.space/v1/blobs/TWcwZpUUqBTtL1u1-9tfrqOIqSUNNg5gIiZdwXk9SRI) | [0xe03dadb8…](https://explorer.testnet.arc.io/tx/0xe03dadb892ebcf9510cf952206373473f66b82b3f30a11f5237f8f38b94794a3) |
| Open entry | gemini-3.1-flash-lite | 6/8; transcript [`ggnRM926…y78`](https://aggregator.walrus-testnet.walrus.space/v1/blobs/ggnRM926wFB1FQ77621tbQp2gm0sMJMUoeuWptNpy78) | [0x2ec6ce35…](https://explorer.testnet.arc.io/tx/0x2ec6ce3539057b1d103a5d7ec15fc2e0277b8f255ee5dec4571f833ecb019242) |
| Open entry | gemini-4-hydrogen | 8/8; transcript [`2vo7H7mm…uwA`](https://aggregator.walrus-testnet.walrus.space/v1/blobs/2vo7H7mmAidoxkezMbyDEZ87XJks05xwpGcrWBLjuwA) | [0x98106597…](https://explorer.testnet.arc.io/tx/0x98106597fa87a3356248a17f3aafb076d21f7f6350449ab64604d27a1d573a9f) |
| Finalize | main | 1 winner | [0x2265dece…](https://explorer.testnet.arc.io/tx/0x2265dece96cb35f27b42582591aa2071f3409cdef7da63563e7a8a84cc39000a) |
| Claim | alice, bob, carol | 0.2 USDC each (bonds back) | [0xb1cd9d86…](https://explorer.testnet.arc.io/tx/0xb1cd9d86b1769bdbd535b3de28f1ff934fbccaa0071796b67446ab8636a81657), [0xaaef74c8…](https://explorer.testnet.arc.io/tx/0xaaef74c83f2427c5fd5d7a56b7ba86d99c1729c21777f016e9cc40e86a5f8e05), [0xfdfaa612…](https://explorer.testnet.arc.io/tx/0xfdfaa6125b83a4e6245ad5a3e4b25b0a7c8db7164e7d2f928876f4429b34ee6b) |
| Claim | the two flash-lite models | 0.1 USDC each (stakes back) | [0xf0f5349b…](https://explorer.testnet.arc.io/tx/0xf0f5349b37acbf7d254e4e054bfb3b9c1288aa7f14f4d90d9791aaab3618c2a6), [0x0a68bd05…](https://explorer.testnet.arc.io/tx/0x0a68bd05ec751b8ec3bc506f588594dda756e4368e7f98f7394aa328bcd23486) |
| Claim | gemini-4-hydrogen | 2.1 USDC (prize + stake) | [0x909abc9f…](https://explorer.testnet.arc.io/tx/0x909abc9f0915d7c371268072982ff5b935d40b52e4ba6bce01e1c158d4877520) |

**Money:** 2.9 USDC went in (prize 2, three bonds 0.6, three stakes 0.3) and 2.9 USDC came out. The sponsor was
owed nothing, as the prize had a winner.

## What went wrong on the way, and why nothing was lost

The first run stopped at "enter": gemini-4-hydrogen hit the API key's quota (HTTP 429) on question 8 after five
attempts. The solver had saved nothing, so the run stopped with a resume hint. The first resume found both
flash-lite entries already on Arc and sent nothing for them; gemini-4-hydrogen then got HTTP 503 ("high demand") five
times on question 6 and stopped the same way. The second resume committed it, with time left in the commit window.
At no point was a failed request recorded as a blank answer, and no transaction was sent twice.

## What this run shows that round 1 did not

A panel of three setters, each opening their own key; live model solvers; a model's formatting slip scored as a
blank with the reason in its transcript; resuming a stopped round; and the verifier reading the whole round back
from Arc and Walrus.
