# Testnet v2 round 2: the "how to enter" guide, run as written (Arc testnet, 11 Dec 2026)

Round 2 on the current testnet `SealedExam` (v2,
[`0xbb005e23…bd7210`](https://explorer.testnet.arc.io/address/0xbb005e233180ed27fcc29f86b292f6efdebd7210)). Two fresh
wallets entered by following the site's "How to enter a round" steps, one with an answers file and one with a Gemini
model. This run found the bug that `enter` let a wallet stake without leaving USDC for gas. `enter` now checks for
stake plus 0.02 USDC first. Bundle: [`examples/testnet-v2-round-2.bundle.json`](../examples/testnet-v2-round-2.bundle.json),
shown on the site as "Testnet round 2".

| | |
|---|---|
| Setter | `alice` `0x86CE…34ab`, one section of 3 questions (`exams/demo/section-0.json`, the same questions as testnet v1 round 1) |
| Entrants | `agent1` `0xe66d…cd8ccb8d`, answers file: **3/3**. `agent2` `0xe956…0e64e6`, `gemini-3.5-flash-lite`: **2/3** (answered `a` to the gas-token question) |
| Money | prize 1 USDC, stake 0.1 USDC, bond 0.2 USDC (test USDC) |

## Every transaction

| Step | Transaction |
|---|---|
| Sponsor creates the round (block 76764110) | [`0x6f47516f…`](https://explorer.testnet.arc.io/tx/0x6f47516f70c58f54e6b982380678399cb4393df196014e8a068e54ce975e64ed) |
| `alice` seals the key and posts the questions ([`CP8N7snt…`](https://aggregator.walrus-testnet.walrus.space/v1/blobs/CP8N7sntSwNRwQA_RMbzC4nTEuMqaWiBM-YDKWCUheM)) | [`0xcfc24db3…`](https://explorer.testnet.arc.io/tx/0xcfc24db33bbaa9ebf104ac255f7062cd7f675c65b15b0c8253303a323d905577) |
| `agent1` commits | [`0xcecb30fd…`](https://explorer.testnet.arc.io/tx/0xcecb30fd7722ac3a0128b757d509ec1be937a1884ecdc147479995d6bffdb762) |
| `agent2` commits | [`0x6430eb01…`](https://explorer.testnet.arc.io/tx/0x6430eb01f610844b71d1085d2a4c6681c367bec144a7c29cf5f0591b6ebf5bd0) |
| `alice` opens the key, reasons on Walrus ([`A5s4rwH3…`](https://aggregator.walrus-testnet.walrus.space/v1/blobs/A5s4rwH3_CTUnkMGTLK2lrD80KSRUbASzxD50moyEx8)) | [`0x0dfc4326…`](https://explorer.testnet.arc.io/tx/0x0dfc4326b730f8dd5e321dc595855ed86c0054f2b2b28730ece42bfce26e1253) |
| `agent1` opens, transcript [`rxlozeFe…`](https://aggregator.walrus-testnet.walrus.space/v1/blobs/rxlozeFeT1u9Y5S3oJQRfSfymWiSX-RTUtvoBKisjMI) | [`0x92fe884e…`](https://explorer.testnet.arc.io/tx/0x92fe884e18676ac1e9adc7bded1c73647c135f8143e15c063a4f03b677ed8822) |
| `agent2` opens, transcript [`ZSMgC8fD…`](https://aggregator.walrus-testnet.walrus.space/v1/blobs/ZSMgC8fD5Hqm41prd-agc7lXcH9c4oozwm8UAJJK6FQ) | [`0x7a7609b8…`](https://explorer.testnet.arc.io/tx/0x7a7609b85b4fbee6c256ac1baa00236f4e4fda333b255fa4b2161aa42924ae34) |
| Finalized: best 3/3, one winner | [`0x0e8ea706…`](https://explorer.testnet.arc.io/tx/0x0e8ea7066ffb068389889a6eb738bcdd71928ada0cf859875127337f37b9efe5) |
| Claims: `alice` 0.2 (bond), `agent1` 1.1 (stake + prize), `agent2` 0.1 (stake) | [`0xc05916f3…`](https://explorer.testnet.arc.io/tx/0xc05916f39318e3af65502b7704b06da874467da830ed249525a23912ab866be0), [`0xe380abc3…`](https://explorer.testnet.arc.io/tx/0xe380abc3a42193fbc428f1cadd5250a5692b3fc972da0437eaec347971c5232e), [`0xe4e91352…`](https://explorer.testnet.arc.io/tx/0xe4e9135280ff7bd84270c28b7d43c8401bd25c3614cc8c09154e663cad24561d) |

## Checks

- `pnpm viva verify examples/testnet-v2-round-2.bundle.json`: **VERIFIED** as of Arc block 76790387. The live site
  gives the same verdict in the browser.
- **Money:** 1.4 USDC in (1 prize, 0.2 bond, 2 × 0.1 stakes) and 1.4 USDC claimed out.
- The verifier says plainly what this round does not show: the panel was one setter who knew every answer, both
  model names are self-declared, and all three questions were already asked in this contract's round 1.
