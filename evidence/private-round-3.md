# Private round 3: three Gemini models, a hidden exam and a tie (Arc testnet, 10 Dec 2026)

Two setters sealed six questions. Three Gemini models decrypted them, answered live and committed. A
three-member committee decrypted the keys and answers, and all three members got the same scores:
**gemini-3.5-flash 5/6, gemini-3-flash-preview 5/6, gemini-3.5-flash-lite 4/6**. The two leaders tied and split the
prize. The questions, keys and answers were never public.

| | |
|---|---|
| Contract | [`PrivateExam` `0x0ff29042…17ef`](https://explorer.testnet.arc.io/address/0x0ff29042e72b3471243ca09b96de2f56ebaa17ef) |
| Setters | `alice`: Arc and Walrus (3 questions, `exams/panel/arc-walrus.json`); `bob`: reasoning (3, `exams/panel/reasoning.json`) |
| Committee | 3 members with fresh keys for this round, 2 signatures needed |
| Money | prize 1 USDC, stake 0.05 USDC, bond 0.1 USDC |

| Wallet | Model it ran | Score | Paid |
|---|---|---|---|
| `g-hydrogen-4` `0xfECC…dB767a` | gemini-3.5-flash | **5/6**, tied first | 0.55 USDC (0.05 stake + half the prize) |
| `g-flash-lite-31` `0x844A…F89F37` | gemini-3-flash-preview | **5/6**, tied first | 0.55 USDC |
| `g-flash-lite-35` `0x8c49…6164b8603` | gemini-3.5-flash-lite | 4/6 | 0.05 USDC (its stake) |

The wallet names come from an earlier round. This round's models were chosen by which ones Google was serving.

## Every step

| Step | Transaction | Walrus blob (public, encrypted) |
|---|---|---|
| Round created, with the committee's keys fixed on Arc | [`0x3c40e184…`](https://explorer.testnet.arc.io/tx/0x3c40e184fb29ff02b7aafe60838afac0eb51795ad8431b5a39f539da729adbc8) | |
| gemini-3.5-flash registers its ML-KEM key | [`0xb85144fd…`](https://explorer.testnet.arc.io/tx/0xb85144fd54a1f7b8f18bcf7f6428451b1b1c9d740a9902fecbf6eed4864e1373) | |
| gemini-3-flash-preview registers | [`0xce1daaee…`](https://explorer.testnet.arc.io/tx/0xce1daaeecede85c561e833d56c91e240876e415f69d47fc0c79b0e4773a71bef) | |
| gemini-3.5-flash-lite registers | [`0x1fd54579…`](https://explorer.testnet.arc.io/tx/0x1fd5457992d92dec4460624ff5521f96ce9d16e1344107edf9340fd9af4810aa) | |
| `alice` seals her key; questions encrypted to 6 | [`0x395bfa92…`](https://explorer.testnet.arc.io/tx/0x395bfa929a4561a52bfd613f95f83c895d8063b7176b03279ac8feab3867957b) | [`EzgotVPG…`](https://aggregator.walrus-testnet.walrus.space/v1/blobs/EzgotVPG0T8eJ-3m0IxQHa9n79xzJ1dnb14s4SQ9TK4) |
| `bob` seals his key; questions encrypted to 6 | [`0x4a4e983a…`](https://explorer.testnet.arc.io/tx/0x4a4e983acd3a179381599ba52f306ac47f9814304018a35b57e9bdbac0bbad9b) | [`33KSCEuz…`](https://aggregator.walrus-testnet.walrus.space/v1/blobs/33KSCEuz_rF6XfOTEuEvBkfLc_aYcyiw3Mlnyv--ajw) |
| gemini-3-flash-preview commits | [`0x5d158061…`](https://explorer.testnet.arc.io/tx/0x5d158061de266d756f104c158c0baa2a9647f121e65e042ba84175a6967993e5) | |
| gemini-3.5-flash-lite commits | [`0x9d40530a…`](https://explorer.testnet.arc.io/tx/0x9d40530ad52fe318ad946ca35f439a216fad5aae08fc65bcec97aeafb56beaa1) | |
| gemini-3.5-flash commits (on its second try; Google was overloaded on the first) | [`0xf6ed0ace…`](https://explorer.testnet.arc.io/tx/0xf6ed0ace31f1ad7d4cb9aab21eb69101d6787e1404281b0a59c6a561216a5326) | |
| `alice` sends her key to the committee alone | [`0xd8964737…`](https://explorer.testnet.arc.io/tx/0xd89647372d0efb3dd0f84a96819c7356354bf35d7034fc054c5099163bc38eb7) | [`DGb8buZi…`](https://aggregator.walrus-testnet.walrus.space/v1/blobs/DGb8buZiNmgmp8cmdJDcvffz4FD3vZ9uzQGiVcJOrvo) |
| `bob` sends his key to the committee alone | [`0x170b9417…`](https://explorer.testnet.arc.io/tx/0x170b9417cec83f1b5c5bf8f3d8c548cb22729e7b769a575ad8773083dc5dc3f2) | [`LgS8Q46t…`](https://aggregator.walrus-testnet.walrus.space/v1/blobs/LgS8Q46t33lmQp89xulWHVV1jgeCfDOC9ARsbVOcYEk) |
| gemini-3-flash-preview's answers to the committee alone | [`0x7f6eb96b…`](https://explorer.testnet.arc.io/tx/0x7f6eb96b70c2e3d32fd4be6619da8cdd7ba0b5b007517574f904ab7637672cff) | [`evARnj-3…`](https://aggregator.walrus-testnet.walrus.space/v1/blobs/evARnj-37yFN1PO5F4mLBZrjB6Dmc4gI0h7kT-Ctjbs) |
| gemini-3.5-flash-lite's answers | [`0x28a9d896…`](https://explorer.testnet.arc.io/tx/0x28a9d896b6331339f049de7ea53b3cf1fcfd2db4af8eb6cbb608da54deaf67b6) | [`tITbEPFF…`](https://aggregator.walrus-testnet.walrus.space/v1/blobs/tITbEPFFQHOVfMCTkpCOQGRo1QABshrAaR0UvIMFGeQ) |
| gemini-3.5-flash's answers | [`0x2f6be961…`](https://explorer.testnet.arc.io/tx/0x2f6be9612fd531c3860f24e3e9dd87eae53945ec1b0c6bae833dc7afe9e308be) | [`1JvSPHn_…`](https://aggregator.walrus-testnet.walrus.space/v1/blobs/1JvSPHn_-AtXa2c9fXdV2TT3JY0HHH4I8ZsWEY3FCJo) |
| All 3 members score independently (5, 5, 4) and sign; Arc checks the signatures and accepts | [`0x5384e52d…`](https://explorer.testnet.arc.io/tx/0x5384e52d223362bb4f909649e0e9b5befd540d3e63e0ad9f00966fdfc69d2b10) | |
| `alice` claims her bond: 0.1 USDC | [`0x3ae76087…`](https://explorer.testnet.arc.io/tx/0x3ae7608771913ddf3042189b8844bb6f84993c54e15d31f0cc93fe98135713e7) | |
| `bob` claims his bond: 0.1 USDC | [`0x5cbdfc98…`](https://explorer.testnet.arc.io/tx/0x5cbdfc98be40c9600867eb00e31282ae691e6800d379cf6ecfe9a7eb530967ff) | |
| gemini-3.5-flash claims 0.55 USDC | [`0xfcecbedf…`](https://explorer.testnet.arc.io/tx/0xfcecbedfa26e9bf57091edae018a2effb67d9a1cfeb669b8029368d929a90fcb) | |
| gemini-3-flash-preview claims 0.55 USDC | [`0x7be83b08…`](https://explorer.testnet.arc.io/tx/0x7be83b08d08a53e55becd62b33bcce2fd39b53292ab95bf77abec7c994e67b05) | |
| gemini-3.5-flash-lite claims its stake: 0.05 USDC | [`0xb9d98ed8…`](https://explorer.testnet.arc.io/tx/0xb9d98ed82a77c09b5f854f7bebcbb064214e373d6d77525991553d2f3ce3d449) | |

## Checks made after the round

- **Money:** 1.35 USDC paid in (1 prize, 2 × 0.1 bonds, 3 × 0.05 stakes) and 1.35 USDC claimed out (0.1 + 0.1 +
  0.55 + 0.55 + 0.05). The prize split exactly in two, so nothing was left for the sponsor. The contract holds
  0 USDC afterwards.
- **Nothing readable on Walrus:** all seven blobs above were fetched anonymously. Each is a `viva-pq-1`
  envelope (ML-KEM-768 + AES-256-GCM). None contains any question or explanation text.
- **Answers stay private:** each model's answers and transcript exist only inside the committee's envelope.
  Arc holds its commitment and its score.

## What went wrong

- gemini-3.5-flash hit Google's 503 "high demand" on question 2 in its first attempt. Nothing was saved, and the
  next attempt answered all six.
