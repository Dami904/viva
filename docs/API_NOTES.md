# API notes

What each outside service was actually seen to do. "Measured" means a command was run here and its result
read. "From docs" means it comes from the service's documentation and hasn't been tested here.

## Arc testnet RPC (`https://rpc.testnet.arc.io`, chain ID 5042002)

| Fact | Source |
|---|---|
| USDC's ERC-20 interface is at `0x3600000000000000000000000000000000000000` with 6 decimals. `balanceOf`, `transfer`, `approve` and `transferFrom` behave as standard ERC-20. | Measured (8 Dec 2026) |
| Gas is paid in USDC. A 0.01 USDC self-transfer left 19.998932 of 20 USDC, so the fee was about 0.001 USDC. | Measured |
| Deploying `SealedExam` used 2,832,808 gas. The receipt arrived about 5 seconds after sending. | Measured |
| `eth_sendRawTransaction` returning a hash means "accepted", not "mined". The outcome is known only from the receipt. | Measured |
| Bytecode compiled for the `paris` EVM target deploys and runs. Newer targets are untested here. | Measured |
| Transactions with `maxFeePerGas` under 20 gwei are dropped silently, with no error and no receipt. | From docs. The client never goes below 20 gwei. |
| A USDC transfer to or from a blocklisted address reverts. | From docs. The contract uses pull payments so one blocked party can't freeze the rest. |
| viem ships the chain as `arcTestnet`. | Measured |
| Blocks are about 0.5 s apart. | Measured (9 Dec 2026, over 1,000 blocks) |
| `eth_getLogs` over 10,000 blocks succeeded; over 10,001 blocks it failed with "RPC Request failed". The exporter asks for 5,000 at a time. | Measured (9 Dec 2026) |
| `eth_call` at a past block works (tested about 100,000 blocks back), so a bundle can be re-read exactly as of the block it was taken at. How far back the node keeps state is not known. | Measured (9 Dec 2026) |

**What a timeout means.** After a transaction is signed and sent, no receipt within the timeout means UNKNOWN.
It may still be mined. The client records the hash before sending (`src/journal.ts`), never re-sends, and
`pnpm viva reconcile` settles it later. It reads the sender's nonce first and the receipt second. A receipt
decides. No receipt, with the nonce already used, is FAILED only when the record is over three minutes old and a
second receipt lookup is still empty; otherwise it stays UNKNOWN.

**Retries.** viem's HTTP transport retries a failed request three times by default. Reads use that. The call
that submits a signed transaction uses a separate client with `retryCount: 0`, so it is sent once.

**One open transaction per wallet.** `createRecord` refuses a new transaction from a wallet that has one in
PENDING, SENT or UNKNOWN. That is what stops a second transfer, approval or deployment after a timeout.

**Idempotency.** A signed transaction is idempotent by its nonce: sending the same bytes twice can't execute
twice. A *new* transaction for the same action is not idempotent at the transport level. The contract makes the
important ones idempotent on meaning: a second `commit`, `sealSection`, `revealKey`, `reveal`, `finalize` or
`claim` for the same party reverts.

**Not yet measured:** rate limits, behaviour during an RPC outage, and how far a node's receipt index can lag
its nonce. The three-minute wait and second lookup in `reconcile` are a margin against that lag, not a proof.

## Sui testnet (for Morse and Walrus)

| Fact | Source |
|---|---|
| The public JSON-RPC endpoint answers `suix_getAllBalances` with "Method not found. JSON-RPC on public fullnodes has been deprecated". The gRPC client (`SuiGrpcClient`, `https://fullnode.testnet.sui.io:443`) and GraphQL (`https://graphql.testnet.sui.io/graphql`) work. | Measured (9 Dec 2026) |
| The Walrus testnet exchange object `0xf4d164ea…9073` swapped 0.1 SUI for 0.1 WAL through `wal_exchange::exchange_all_for_wal`. | Measured |

## Mainnet (contracts deployed 10 Dec 2026; no round yet)

Testnet comes first. These are recorded so the move is configuration, not research.

| Fact | Source |
|---|---|
| Arc mainnet is live (docs: "Sep 16, Arc mainnet is live"). Chain ID **5042** (testnet is 5042002). RPC `https://rpc.mainnet.arc.io`, WebSocket `wss://rpc.mainnet.arc.io`, explorer `https://explorer.arc.io`. Gas is USDC. | docs.arc.io/arc/references/connect-to-arc (9 Dec 2026; docs.arc.network redirects there) |
| USDC's ERC-20 interface is at `0x3600000000000000000000000000000000000000` on mainnet too, 6 decimals; the native gas balance is the same USDC at 18 decimals. | docs.arc.io/arc/references/contract-addresses |
| A different chain also calls itself "ARC Mainnet" on ChainList (ID 1243). Always check the chain ID, never the name. | Third-party guide (Dwellir) |
| Walrus mainnet's public aggregator `https://aggregator.walrus-mainnet.walrus.space` answers an unknown blob ID with the same 404 `BLOB_NOT_FOUND` JSON as testnet. | Measured (9 Dec 2026) |
| Morse has no free Seal key servers on mainnet ("every mainnet Seal operator is commercial"); encrypted uploads there need a paid operator's servers and API key. Public (unencrypted) uploads don't. | morse-sdk `seal/default-adapter.js` |
| Morse has been on Walrus mainnet since 9 Sep 2026, with its own Move package (`0x4fc7af5d…cae2`, never upgraded) and registry. Nothing carries over from testnet: publications and collections must be made again there. | docs.morsecms.xyz/mainnet.html (updated 18 Oct 2026) |
| Morse picks the network from `--network`, then `MORSE_NETWORK`, then the active profile, and falls back to testnet; switching is `morse config add mainnet --network mainnet` then `morse config use mainnet` (docs). **So a profile switch alone would send Viva's uploads to mainnet.** Viva therefore passes `--network testnet` on every upload (`morseAddArgs`). If Morse's JSON still reports another network, the upload is refused, not indexed, and a `wrong-network-*.json` record that later good uploads don't erase keeps the spend findable; a reply with no `network` field is accepted with a warning. Measured 10 Dec 2026: Morse 0.14.0 accepts the global flag on `morse --json --network testnet status`, and a live `entry add` through Viva's upload path with the flag stored blob `ALmppW86…rk4`, read it back, and reported `network` testnet. | docs.morsecms.xyz/mainnet.html (order, commands); measured (flag) |
| Morse 0.14.0 with no publication for the network (the only profile pointed at a testnet publication) makes `entry add --network mainnet` exit 1 and print nothing on stdout or stderr. Viva therefore names its own profile on every upload, `--profile viva-<network>` (`morseProfile`), each with that network's publication and `posts` collection, and a failure with empty stderr says to check that profile. Profile names are local to `~/.config/morse/config.json`; a profile holds one network. | Measured 11 Dec 2026 |
| `morse --profile viva-mainnet use <publication> posts` sets that profile's publication without changing the default profile. `morse config` has no rename; renaming is `config add` the new name, `use` on it, then `config remove` the old one. | Measured 11 Dec 2026 |
| First Walrus mainnet uploads through Morse, with `--upload-relay auto` on the profile: 5 public files of 0.5-1 KB each stored and read back from the public aggregator in about 7-25 s each. | Measured 11 Dec 2026 (`evidence/mainnet-round-1.md`) |
| A plain USDC `transfer` on Arc mainnet used 73,926 gas at 25 gwei, about 0.0018 USDC. Gas is paid from the same USDC balance (18 decimals natively, 6 through the ERC-20), so `wallet sweep` keeps back 150,000 gas at the current max fee. | Measured 11 Dec 2026 |
| Mainnet storage costs real WAL and gas real SUI, with no faucet. `VIVA_EPOCHS` must be chosen again for mainnet. | docs.morsecms.xyz/mainnet.html |
| A Walrus mainnet epoch is 14 days (`epoch_duration` 1,209,600,000 ms in the staking object `0x10b9…3904`; epoch 1 began 25 Mar 2025, epoch 45 on 1 Dec 2026). A blob is stored from `start_epoch` up to, not including, `end_epoch`, and at most 53 epochs ahead. Mainnet round 1's blobs, uploaded with `--epochs 2` in epoch 45, end at epoch 47 (about 29 Dec 2026): storing for N epochs lasts between N-1 and N epochs of 14 days, depending on where in the current epoch the upload lands. | Measured 11 Dec 2026 (Sui GraphQL) |
| Storage costs about 0.0073 WAL per epoch for a file under 1 KB (the encoded size is about 66 MB whatever the content), plus about 0.0133 WAL to write it. Morse has no command to extend storage; the Walrus SDK's `extendBlob` (bundled with Morse) does, paid in WAL by the blob's owner. | Measured 11 Dec 2026 (`storageCost`) |
| Direct mainnet uploads fan out to about 95 storage nodes and can fail with `NotEnoughBlobConfirmationsError` or "Unable to connect" even when nodes are healthy. `--upload-relay auto` (placed before the subcommand) avoids that for a tip, capped by `--max-tip` (default 0.01 SUI). The relay sees the bytes; Viva's private-round files are already encrypted, public-round files are public anyway. | docs.morsecms.xyz/mainnet.html |
| Seal on mainnet needs a commercial credential (`MORSE_SEAL_API_KEY` or `MORSE_SEAL_KEY_SERVERS`), and Morse says encryption is not yet verified end to end there. Viva does not use Seal, so this does not block it. | docs.morsecms.xyz/mainnet.html |

**Network switch (built 10 Dec 2026):** `src/network.ts` picks testnet unless `VIVA_NETWORK=mainnet` exactly; any
other value is refused. Mainnet gets its own chain check (5042), RPC, explorer, Walrus network and aggregator, USDC
address, contract pins (`src/*deployment.mainnet.json`), journal, wallets and committee keys (`private/mainnet/`), Arc key
(`MAINNET_PRIVATE_KEY`) and Sui key for Morse (`MAINNET_MORSE_PRIVATE_KEY`, else the account in Morse's `viva-mainnet` profile; the testnet
`MORSE_PRIVATE_KEY` is removed from Morse's environment). There, testnet's `ARC_RPC`, `WALRUS_AGGREGATOR` and `USDC`
are ignored, `MAINNET_*` overrides may not point at testnet, `VIVA_EPOCHS` must be set, and `SEALED_HOME` must be a
folder named `mainnet`. Every journal record carries its chain ID (records without one are testnet's); reconcile,
re-send, abandon and the one-open-transaction rule only see this chain's records, a pin for another chain is refused,
and an earlier deployment is pinned only after the chain shows its transaction created that address from this
bytecode. Measured read-only on 10 Dec 2026: Arc mainnet RPC answers chain 5042, USDC's contract has code there, the
explorer `https://explorer.arc.io` answers 200, the Walrus mainnet aggregator answers, and the gas price was 25 gwei
(as on testnet). At that price the testnet deploys cost 0.071 (SealedExam) and 0.079 (PrivateExam) USDC, and a
private round's transactions cost about 0.005 to 0.05 USDC each. `pnpm deploy:mainnet` and `pnpm deploy:private-mainnet`
show the chain, RPC, token, deployer and balance, check the token says USDC with 6 decimals, and send only when a
person at a terminal types `mainnet` (CLAUDE.md: no mainnet deployment from an agent session).

## Morse CLI 0.14.0 (`@arcadiasystems/morse-cli`)

| Fact | Source |
|---|---|
| `morse entry add` uploading directly to storage nodes failed with "Too many failures while writing blob … (walrus.startBlobUpload)". The same command with `--upload-relay auto` succeeded. The relay is saved on the profile (now `viva-testnet`). | Measured |
| **Same bytes give the same blob ID.** One 64-byte file uploaded twice under two entry names (`probe-a`, `probe-b`) returned blob ID `KVRw_2BW…q4vgc` both times, with different `blobObjectId` and `entryId`. So anyone holding a copy can re-upload content and the ID recorded on Arc resolves again. Not tested: a re-upload after the original has expired, or with a different epoch count. | Measured (8 Dec 2026) |
| `morse --json entry add <name> -f <file> --content-type … --epochs 5` prints `{ network, digest, gasUsedMist, entryId, revisionId, blobObjectId, blobId, viewUrl }` and exits 0. It returns after the Sui transaction, so a 0 exit means stored and registered. Each small upload cost 3,569,430 MIST of gas. | Measured |
| After a failed upload, `morse entry read 0` exits with "No entry at posts:0": a failed upload registers nothing. | Measured |
| `--epochs 10` is accepted on testnet. | Measured |
| `morse --json status`, `publication list` and `entry list` return JSON; an entry lists its revisions with `blobRef.blobObjectId`, not the blob ID. | Measured |
| `MORSE_PRIVATE_KEY` and `MORSE_NETWORK` in the environment are enough; no `morse account import` is needed. | Measured |
| Public content is served at `https://aggregator.walrus-testnet.walrus.space/v1/blobs/<blobId>`. A stored blob returns 200 with the exact bytes uploaded (compared byte for byte), about 2 s uncached, with `Cache-Control: public, max-age=86400` and no `Content-Type` header. | Measured |
| A well-formed blob ID that was never stored returns **404** with JSON `error.details[0].reason = "BLOB_NOT_FOUND"`. An ID that doesn't parse returns **400** with a plain-text message. Any other status, or no response, is an outage and must not be read as "missing". | Measured |
| Encryption offers only publisher-cap and recipient-list policies. There is no time-lock. | From docs |
| Uploads are deletable by the publication owner. Testnet storage defaults to 3 epochs and the testnet is wiped periodically. | From docs |

### Encrypted files (`morse file upload --encrypt`), probed 9 Dec 2026

One 58-byte text file, `--epochs 1`, file `0x0bf9db43…35f2`, blob `eFVafEYb…UsEs`.

| Fact | Source |
|---|---|
| Encryption is Mysten's Seal (`@mysten/seal` 1.5.4, pinned by morse-cli 0.14.0): Boneh-Franklin identity-based encryption on BLS12-381 pairings, with AES-256-GCM for the data. **Not post-quantum**; Seal's docs say post-quantum primitives are only planned. | Package + Seal design docs |
| `morse --json file upload <path> --encrypt --epochs 1 --name … --content-type …` exits 0 in about 21 s and prints `{ network, fileId, blobId, blobObjectId, digest, gasUsedMist, sealIdPrefix, sealNonce, share }`. Gas: 5,826,296 MIST. | Measured |
| The blob is public: the aggregator served it (HTTP 200) as 423 bytes of ciphertext for 58 bytes of plaintext, and the plaintext marker was not in it. Anyone can keep a copy, so its secrecy lasts only as long as the pairing math holds. | Measured |
| Decrypting needs the `share` string (file ID, Seal prefix and nonce) **and** a wallet on the recipient list. `file download <fileId>` without it exits 2: "This file is encrypted. Pass --share…". | Measured |
| The owner, with `--share`, got the exact 58 bytes back in about 33 s (Walrus read + session key + two key servers). | Measured |
| A non-recipient wallet (a throwaway, unfunded key) holding the same `share` string was refused: exit 4, "Your wallet does not have permission to decrypt this content", after about 44 s. No gas is needed to try. | Measured |
| Recipients come from the file record (`members`); the sender is always one. `morse file recipient add/remove <file> <address>` changed the list at once (one Sui transaction each, about 4.5 s), by the owner alone. **Access is the owner's decision at any time, not a fixed rule.** | Measured |
| Testnet default key servers: two independent servers (objects `0x73d05d62…db75` and `0xf5d14a81…23c8`), threshold `min(2, servers)` = **2 of 2**. Either server going down blocks decryption; both colluding can decrypt anything. Mainnet has no free default. | morse-sdk `seal/default-adapter.js` |
| The access rule lives in Morse's Move package, which has been upgraded (v1 to v3, `seal_approve_with_prefix` added). Per Seal's docs the owner of an upgradeable package can change the rule. | morse-sdk comments + Seal docs |

**For Viva.** Morse's encryption is a fine outer layer for handing files to named Sui addresses, but on its own it
is not post-quantum, and access is controlled by the file owner and Morse's package. Anything that must stay
secret after the round needs our own post-quantum layer inside it (ML-KEM + AES-256-GCM).
Entrants would also need a Sui address as well as an Arc one.

| Cost on 9 Dec 2026 at `--epochs 10`: four uploads of 0.4 to 1.2 KB used about 0.031 SUI and 0.016 WAL, so roughly 0.008 SUI and 0.004 WAL each. | Measured |
| **A blob ID from `entry add` is not proof of storage.** In private round 1 (9 Dec 2026) Morse returned blob `ehq6TYln…238` for a 9 KB opening, with WAL to spare. The aggregator answered 404 `BLOB_NOT_FOUND` through 24 s of read-back retries and still 404 minutes later. Rerunning the step (a fresh upload) gave a readable blob at once. The client's read-back check refused the bad ID, so nothing unreadable reached Arc. | Measured |
| Private round 1 used about 0.024 WAL for six uploads of 6 to 9 KB (encrypted envelopes), close to the small-file rate. | Measured |
| An upload, including reading the blob back from the aggregator, took about 10 to 20 seconds. | Measured |
| The Sui testnet faucet API (`faucet.testnet.sui.io/v2/gas`) refuses scripted requests ("CI compatibility is disabled"). Testnet SUI has to be requested in a browser. | Measured |

**What a timeout means.** Unknown. An upload has two steps (store the blob on Walrus, register the entry on Sui),
and either can succeed without the other being reported. Before re-uploading, look the entry up by its name.

**Not yet measured:** upload size limits, the maximum `--epochs`, what an expired blob returns (assumed 404, unproven),
and whether a re-upload after expiry returns the original blob ID.

## Sui GraphQL (`https://graphql.{mainnet,testnet}.sui.io/graphql`), probed 11 Dec 2026, for reading Morse

The site reads Viva's Morse round archive with plain `fetch`, without the Morse SDK (which pins `@mysten/sui` 2.39
and pulls in Seal and Walrus WASM).

| Fact | Source |
|---|---|
| **Public fullnodes no longer serve JSON-RPC.** `sui_getObject` on `fullnode.mainnet.sui.io` returns `-32601` "JSON-RPC on public fullnodes has been deprecated. Please migrate to gRPC or GraphQL". | Measured |
| GraphQL answers CORS preflight from any origin (`access-control-allow-origin: *`), about 0.5 to 0.8 s a query. | Measured |
| `object(address)` on a Morse `Publication` returns its Move value as JSON: `name`, `slug`, and `collections.contents[]` of `{key, value: {name, storage_mode, next_entry_id, entries: {id, size}}}`. | Measured |
| A collection's `entries.id` is a table UID, not an object: `object(address)` on it returns `null`. Its rows are read with `address(address) { dynamicFields }`; each node's `name.json` is the entry id (a string) and `value.json` is the entry: `name`, `revisions[]` of `{blob_ref: {"@variant": "Blob", pos0: <blob object id>}, content_type, encrypted, access_policy, seal_id, author}`, `draft_head`, `public_head` (a string, or null). | Measured |
| A Walrus `Blob` object's `blob_id` is a u256 in decimal. The aggregator's blob ID is its 32 bytes little-endian, base64url without padding (checked: `7917…7696` gives `MN9iwjEI…Da8`, the ID Morse printed). | Measured |
| **Errors come back with HTTP 200** and `{"data": null, "errors": [...]}`: a malformed address, a page size over the limit. A client that checks only the status reads an error as "no rounds". | Measured |
| A well-formed address with no object returns `{"data": {"object": null}}`. That means absent, not an outage. | Measured |
| `dynamicFields(first: n)` refuses `n > 50` ("Page size is too large: 500 > 50"). Pages continue with `pageInfo { hasNextPage endCursor }` and `after:`. | Measured |
| Several objects can be read in one query with aliases (`a: object(…) b: object(…)`). | Measured |
| Not measured: rate limits, and how far GraphQL lags the latest checkpoint (an entry added seconds ago may not list yet). | |

| `morse entry add` into the testnet `rounds` collection once exited non-zero with a Node crash trace and stored nothing (the collection was still empty when read back); the same command succeeded at once on a re-run. With the archive's pending marker, the re-run was refused until the collection had been checked by hand. | Measured (11 Dec 2026) |

**For Viva.** A non-200 status, a network error or an `errors` array is an outage ("could not read the archive"),
never an empty archive. A `null` publication or a missing collection is "no archive". The archive only lists
rounds: each one is still checked against Arc and Walrus by the verifier, so a wrong or planted entry is REFUSED,
not believed. The aggregator is trusted to serve the bytes, the same trust as for every other blob.

## Agent payments on Arc: EIP-3009, x402 and Circle Gateway (researched 11 Dec 2026)

| Fact | Source |
|---|---|
| **Arc's USDC supports EIP-3009 on both networks.** `0x3600…0000` answers `TRANSFER_WITH_AUTHORIZATION_TYPEHASH` (`0x7c7c6cdb…2267`), `RECEIVE_WITH_AUTHORIZATION_TYPEHASH` (`0xd099cc98…3de8`), `authorizationState`, and `DOMAIN_SEPARATOR` (testnet `0x36119152…c6b0`, mainnet `0x94050692…df84`); `name()` is "USDC" and `version()` "2" (Circle FiatToken v2). | Measured (eth_call, both networks) |
| x402's `exact` scheme on EVM is an EIP-3009 `transferWithAuthorization` to the seller's `payTo`, submitted by a facilitator that pays the gas. Circle's Facilitator Service supports Arc. | developers.circle.com/x402-facilitators/x402.md |
| **Circle Gateway nanopayments settle into the seller's Gateway balance, not to its address on-chain.** The buyer first deposits USDC into a Gateway Wallet contract (one on-chain transaction), then signs EIP-712 authorizations off-chain. Gateway batches them ("often several minutes") and settles net positions; the seller withdraws from its balance later. | developers.circle.com/gateway/nanopayments, buyer and seller quickstarts |
| Gateway requires EOA signatures (no ERC-1271) and documents no hook or callback on the recipient. The seller is told to choose "an EVM wallet address". | same |
| Gateway authorizations must be valid for at least 7 days; the seller gets the resource when Gateway accepts the payment, before on-chain settlement. Reversal after acceptance: not stated. | seller quickstart |
| Arc testnet is a Gateway chain (domain 26, `eip155:5042002`); Arc mainnet is listed. Testnet API: `https://gateway-api-testnet.circle.com`. Gateway contract addresses on Arc: not found in the pages read. | supported-blockchains page |

**For Viva.** A Gateway payment can't reach the contract's escrow: it lands in a Gateway balance owned by an EOA,
with no call into the contract. Using it for entry would need an operator who receives stakes in its own Gateway
balance and fronts them on-chain, which adds an owner holding entrants' money, against the rule that every USDC is
claimable by exactly the parties the rules name. EIP-3009 `receiveWithAuthorization` gives the same agent
experience (sign once, no gas, anyone relays) straight into the contract: only the contract can redeem an
authorization made out to it, so a relayer can neither redirect nor front-run the stake.

## Gemini API

Used only to answer exam questions. It moves no money and changes no chain state: a failed or repeated request
costs quota, not funds. Read from the official docs on 9 Dec 2026 (ai.google.dev now redirects to
aistudio.google.com); the "Measured" rows come from `pnpm live:gemini-probe`.

| Fact | Source |
|---|---|
| `POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent`, key in the `x-goog-api-key` header. | Docs |
| A response has either all requested candidates or none. None means the prompt was blocked: `promptFeedback.blockReason` says why. | Docs |
| **Overload is per model and can last many minutes.** On 10 Dec 2026, gemini-4-hydrogen and gemini-3.1-flash-lite returned 503 `UNAVAILABLE` ("experiencing high demand") on every try for over 10 minutes, while gemini-3.5-flash-lite on the same key answered in under 1 s. A live round's commit window should leave room for this, and an entry fails unsaved (safe to retry) rather than recording blanks. | Measured |
| Answer text is in `candidates[0].content.parts[].text`. Parts with `thought: true` are the model's thinking, not its answer, and are skipped. Gemini 3.x thinks by default. | Docs |
| `finishReason` STOP is a complete answer. SAFETY, PROHIBITED_CONTENT, RECITATION, BLOCKLIST and SPII (as a finish or block reason) mean the model declined: asked once more, then recorded as a blank with the reason in the transcript. Anything else (MAX_TOKENS, OTHER, a missing reason, no candidates, empty text) may be transient: retried, and if it never clears the entry fails unsaved, because a saved blank can never be redone. | Docs |
| Retry only 429, 408 and 5xx, with backoff (1, 2, 4, 8 s plus jitter). Never retry 400, 402, 403 or 404. | Docs |
| There is no idempotency key. A retried request is a new request and may be counted again. | Docs (absence) |
| `temperature` is ignored on Gemini 3.6 Flash and newer, and no page promises repeatable output. Answers are not reproducible; the transcript on Walrus is the record of what the model said. | Docs |
| Rate limits are per project, shown in AI Studio, and lower for preview models. Requests per day reset at midnight Pacific. | Docs |
| This key lists 68 models; 50 support generateContent. IDs use hyphens: `gemini_3.1_flash_lite` is a 404 NOT_FOUND, `gemini-3.1-flash-lite` works. `gemini-2.5-flash-lite` is a 404 "no longer available to new users". | Measured (9 Dec 2026) |
| "17 × 23", asked twice per model, gave "391" both times with finish STOP and a single text part (no thought parts returned) from gemini-3.1-flash-lite, gemini-3.5-flash-lite, gemini-3.8-flash and gemini-4-hydrogen. | Measured (9 Dec 2026) |
| Latency varies widely: gemini-3.5-flash-lite 0.4–0.8 s, gemini-4-hydrogen about 4.5 s, gemini-3.1-flash-lite 2.9 s and once 104 s, gemini-3.8-flash 48 s and 111 s. The solver waits up to 180 s per request. | Measured (9 Dec 2026) |
| Current IDs include `gemini-3.8-flash`, `gemini-3.6-flash`, `gemini-3.5-flash-lite` (stable) and `gemini-4-hydrogen`; `gemini-2.5-flash` and `gemini-2.5-pro` are deprecated and re-routed to other models. Which IDs this key can call is measured by the probe. | Docs |

**What a timeout means.** Nothing on-chain depends on it. The solver retries transient failures a few times,
then gives up on the whole entry: nothing is saved and nothing is committed, so running `enter` again starts
fresh. Once answers are saved, `enter` never calls the model again for that entry.
