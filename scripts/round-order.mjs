// Which example bundles the site shows, in order: testnet rounds (the first contract's, then each later contract's,
// named testnet-vN-round-M), then mainnet rounds, each by number. The page opens on the last one. Kept apart from
// build-web.mjs so the order is tested.

export const ROUND_FILE = /^(?:(mainnet)-|testnet-v(\d+)-)?round-(\d+)\.bundle\.json$/;

/** @param {string[]} files @returns {string[]} */
export function siteRounds(files) {
  const key = (f) => {
    const m = ROUND_FILE.exec(f);
    return [m[1] ? 1 : 0, Number(m[2] ?? 1), Number(m[3])];
  };
  return files.filter((f) => ROUND_FILE.test(f)).sort((a, b) => key(a)[0] - key(b)[0] || key(a)[1] - key(b)[1] || key(a)[2] - key(b)[2]);
}
