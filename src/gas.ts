// USDC is Arc's gas token, so an entrant needs more than its stake.

/**
 * USDC (6 decimals) an entrant should hold beyond the stake: enough gas for approve, commit, open and claim. Measured on
 * Arc testnet round 2 at 25 gwei: approve + commit about 0.0035, open 0.0048, claim 0.0019, about 0.01 in all. This is
 * twice that. `enter` refuses to start with less, and the site tells entrants to fund this much.
 */
export const ENTRANT_GAS_RESERVE = 20_000n;
