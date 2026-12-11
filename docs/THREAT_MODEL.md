# Threat model

## Parties and keys

| Party or key | Power |
|---|---|
| Sponsor wallet | Funds a round, picks the panel and the terms. No power after creation. |
| Setter wallet | Seals one section's key and later opens it. Holds that section's salt and answers until then. |
| Entrant wallet | Commits one entry and later opens it. Holds its own salt and answers until then. |
| `PRIVATE_KEY` in `.env` | The Arc testnet wallet used for deployment and demos. Testnet USDC only. |
| `MORSE_PRIVATE_KEY` in `.env` | The Sui testnet wallet that owns the Morse publication. Can upload and delete stored content. Read only by the Morse CLI, which `src/walrus.ts` runs. |
| `private/wallets/<name>.json` | Plaintext keys of the local setter and entrant wallets (`pnpm viva wallet new`), one file each, written once. Git-ignored, file mode 0600 (which Windows ignores: there the files are readable by anyone who can read the folder). Testnet only. |
| `GEMINI_API_KEY` in `.env` | Calls the model for demo entrants. Not used by any code yet. |
| `ARC_RPC` and `USDC` in `.env` | Optional overrides for the RPC URL and the token address. Whoever sets them chooses which node the client believes and which token it approves and transfers. |
| The contract | Holds all USDC in play. Has no owner, admin, upgrade or pause. |

Nobody holds a key that can change the contract, a sealed key, a committed entry, or a payout.

## If each is compromised

- **A setter's wallet or salt, before the key is opened:** the attacker learns that section's answers and can
  enter and score full marks on it. They cannot change the key. Other sections are unaffected.
- **A setter's wallet, at opening time:** the attacker can refuse to open. That section scores 0 for everyone
  and the bond goes to the winners.
- **An entrant's wallet:** the attacker can claim that entrant's payout. They cannot change the committed
  answers, and cannot open the entry without the salt.
- **An entrant's salt and answers, before commits close:** a rival can copy the answers into their own entry.
  The files in `private/` are the secret; keep them off shared machines.
- **The sponsor's wallet:** the attacker can create rounds with the sponsor's USDC. Existing rounds are
  unaffected.
- **`MORSE_PRIVATE_KEY`:** the attacker can delete stored content or upload more. They cannot make changed
  content verify, because Arc holds the hash of the original bytes. Deletion makes content unavailable until
  someone re-uploads a saved copy.
- **`private/` (wallets, salts, saved keys and answers):** whoever reads it can spend the local wallets' testnet
  USDC and learn unopened keys and answers before they are opened. Whoever deletes it loses those wallets and
  the salts, so sealed keys and committed entries can't be opened (bonds and stakes are forfeit). Keep it off
  shared machines and out of shared backups.
- **`PRIVATE_KEY`:** loss of the testnet USDC in that wallet. The deployed contract is unaffected.
- **`MAINNET_PRIVATE_KEY`:** loss of the real USDC in mainnet `main`, and of whatever it is owed by rounds it
  sponsored. Helper wallets under `private/mainnet/` hold real USDC too. The deployed contracts are unaffected, and no
  other party's escrowed USDC can be taken: payouts go only to the addresses the rules name.
- **`MAINNET_MORSE_PRIVATE_KEY` (the `viva-mainnet` Morse account):** loss of its SUI and WAL. The same account owns
  Viva's mainnet Morse publication, so the attacker can add, revise or leave out entries in `posts` and `rounds`.
  They can't make a false round pass: the site and `viva verify` check every archived bundle against Arc and Walrus,
  so a planted or edited entry is REFUSED. Leaving rounds out of the archive only hides them from the site's list;
  the rounds stay on Arc, and their committed bundles stay in this repo.
- **`GEMINI_API_KEY`:** someone else's usage is billed to the key's owner. No effect on any round.
- **The Arc RPC provider:** a lying or failing RPC can make a client show wrong data or see no receipt. The
  client treats a missing receipt as UNKNOWN and never re-sends. The verifier reports CAN'T CERTIFY when it
  can't reach the chain, and anyone can re-run it against another RPC.
- **`ARC_RPC` or `USDC` set wrongly or by an attacker:** the client refuses to sign unless the RPC reports
  its own network's chain, 5042002 on testnet or 5042 under `live:mainnet`, so an RPC for any other chain is
  rejected (`assertChainId`, tested). On mainnet the testnet overrides in `.env` are ignored. A wrong `USDC` address
  on Arc testnet is not detected: approvals and transfers would go to that token. The deployed contract's own
  token address is fixed at deployment and can't be changed by this setting.
- **The Walrus aggregator:** it can withhold content or serve wrong bytes. Wrong bytes fail the hash check.
  Withheld content is CAN'T CERTIFY for that content, never VERIFIED.

### Private rounds (`PrivateExam`)

- **A committee member's Lamport seed:** whoever holds it can sign as that member, once, for that round. One
  member alone can't reach the majority. A colluding majority can sign any scores (send the prize to anyone
  who opened, or refuse every opening so stakes go to the sponsor) and can leak the questions and answers. It
  cannot move USDC outside the payout rules, and if it never signs, the round is cancelled with full refunds.
- **A committee member's ML-KEM seed:** whoever holds it can read every key and opening sent to the committee in
  rounds that used that key, including old ones stored on Walrus. Use a fresh key per round.
- **An entrant's ML-KEM seed (`kem-*.json`):** lets someone read that round's questions, nothing more.
- **The sponsor:** fixes the committee, its signing commitments and encryption keys on Arc at creation. Every
  client checks each encryption key against the hash Arc stored, so nobody can swap one in later; a sponsor who
  picks a dishonest committee is the trust assumption above.
- **A setter:** can wrap a wrong copy for one entrant. The entrant's client detects it (the plaintext doesn't
  hash to what was sealed) but Arc can't. Can post an unopenable key opening, which forfeits their bond.
- **A registrant:** can register junk of the right length. Setters leave them off the questions
  (`entrantRecipients`); the round goes on.

## Out of scope

- Collusion between setters, or between a setter and an entrant.
- Many entries from one person.
- Proving which model produced an answer.
- A setter sealing a wrong answer on purpose.
- Attacks on Arc's consensus, on USDC's own contract, or on keccak256.
- Front-running: a commitment is bound to its sender, so copying one from the mempool gains nothing. Reveals
  happen after commits close, so seeing one can't help another entry.

## Known limitations

See `docs/LIMITATIONS.md`.
