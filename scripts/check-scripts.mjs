// Guardrails that fail the build instead of living in a document.
//
// 1. A package script whose code can reach a wallet, an API key or the chain (directly or through any import)
//    must be named live:* or deploy:*. The one exception is `viva`, the user-facing CLI.
// 2. Every script file a package script names must exist.
// 3. The offline tests can never reach such code.
// 4. No workflow runs a live:, deploy: or viva script.
// 5. No code opens a .env file itself (programs load it through dotenv), and no test touches private/.
// 6. Mainnet guards in code the offline tests can't import are still there (MAINNET_GUARDS).
import fs from "node:fs";
import path from "node:path";

const pkg = JSON.parse(fs.readFileSync("package.json", "utf8"));
const LIVE_NAME = /^(live|deploy):/;
const CLI = new Set(["viva"]);
const LIVE_CODE = /from "dotenv|import "dotenv|PRIVATE_KEY|API_KEY|createPublicClient|createWalletClient|\bfetch\(/;
const bad = [];

function resolve(from, spec) {
  const base = path.join(path.dirname(from), spec);
  for (const c of [base, base.replace(/\.js$/, ".ts"), base.replace(/\.js$/, ".mjs")]) {
    if (fs.existsSync(c) && fs.statSync(c).isFile()) return c.replace(/\\/g, "/");
  }
  return null;
}

/** The first live file reachable from `entry` through relative imports, or null. */
function reachesLive(entry, seen = new Set()) {
  const f = entry.replace(/\\/g, "/");
  if (seen.has(f)) return null;
  seen.add(f);
  const src = fs.readFileSync(f, "utf8");
  if (LIVE_CODE.test(src)) return f;
  for (const m of src.matchAll(/(?:from|import)\s*\(?\s*"(\.{1,2}\/[^"]+)"/g)) {
    const next = resolve(f, m[1]);
    const hit = next && reachesLive(next, seen);
    if (hit) return hit;
  }
  return null;
}

for (const [name, cmd] of Object.entries(pkg.scripts)) {
  for (const m of cmd.matchAll(/(?:tsx|node)\s+(?:--\S+\s+)*([\w./-]+\.(?:ts|mjs|js))/g)) {
    const file = m[1];
    if (!fs.existsSync(file)) {
      bad.push(`script "${name}" names ${file}, which does not exist`);
      continue;
    }
    if (file === "scripts/check-scripts.mjs") continue;
    if (file === "scripts/on-mainnet.mjs") {
      // The launcher runs the file after it on mainnet: always live, and that file must exist too.
      const target = /on-mainnet\.mjs\s+([\w./-]+\.(?:ts|mjs|js))/.exec(cmd)?.[1];
      if (!target || !fs.existsSync(target)) bad.push(`script "${name}" runs on-mainnet.mjs without an existing file to run`);
      if (!LIVE_NAME.test(name)) bad.push(`script "${name}" runs on mainnet; name it live:* or deploy:*`);
      continue;
    }
    const live = reachesLive(file);
    if (live && !LIVE_NAME.test(name) && !CLI.has(name)) bad.push(`script "${name}" reaches live code (${live}); name it live:* or deploy:*`);
  }
}

for (const f of fs.readdirSync("test").filter((f) => f.endsWith(".ts"))) {
  const live = reachesLive(`test/${f}`);
  if (live) bad.push(`test/${f} reaches live code (${live}); offline tests must not`);
  if (/private\//.test(fs.readFileSync(`test/${f}`, "utf8"))) bad.push(`test/${f} refers to private/`);
}

const wf = ".github/workflows";
for (const f of fs.existsSync(wf) ? fs.readdirSync(wf) : []) {
  const src = fs.readFileSync(`${wf}/${f}`, "utf8");
  const m = /pnpm\s+(?:run\s+|-s\s+)*((?:live|deploy):[\w:-]+|viva)\b|((?:tsx|node)\s+\S*(?:deploy|live-|cli|on-mainnet)\S*)/.exec(src);
  if (m) bad.push(`${wf}/${f} runs "${m[1] ?? m[2]}"; CI must not run live code`);
}

const walk = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
for (const f of ["src", "scripts", "test"].flatMap(walk).filter((f) => /\.(ts|mjs|js)$/.test(f))) {
  if (f === "scripts/check-scripts.mjs") continue;
  if (/(readFile|readFileSync|createReadStream|openSync|env-file)[^\n]*\.env(?!\.example)\b/.test(fs.readFileSync(f, "utf8"))) bad.push(`${f} opens a .env file; only dotenv may`);
}

// Mainnet guards in code the offline tests can't import. Each entry: a file and text that must stay in it, so
// deleting the guard fails the build.
const MAINNET_GUARDS = [
  ["src/chain.ts", 'NETWORK.name === "mainnet" ? "MAINNET_PRIVATE_KEY" : "PRIVATE_KEY"', "mainnet uses its own funded key"],
  ["src/walrus.ts", "network().walrus", "Morse uploads to the Walrus network matching Arc"],
  ["src/walrus.ts", "network().aggregator", "reads come from the matching Walrus network"],
  ["src/walrus.ts", "network().epochs", "mainnet storage epochs are chosen, not defaulted"],
  ["src/walrus.ts", "delete env.MORSE_PRIVATE_KEY", "the testnet Sui key is never passed to a mainnet upload"],
  ["scripts/deploy.ts", "deployWithConfirmation({", "a mainnet deploy waits for a person to type mainnet"],
  ["scripts/deploy.ts", "ACTION, NETWORK.chainId, retiredAddresses())", "only this chain's journal records can be pinned"],
  ["scripts/deploy.ts", "checkDeployTx(", "an earlier deployment is checked on-chain before it is pinned"],
  ["src/chain.ts", "{ to: USDC, data, ...limits }", "a sweep signs with the gas limit and fees its reserve was sized from"],
  ["src/chain.ts", "{ ...(await fees()), ...tx }", "a caller's fixed gas and fees win over the estimate"],
  ["src/round.ts", "balance: (who) => usdcBalance(who)", "enter checks the wallet covers the stake plus gas before sending"],
];
for (const [file, text, why] of MAINNET_GUARDS) {
  if (!fs.existsSync(file)) continue; // only in this repo; the guardrail tests run on small fixture projects
  if (!fs.readFileSync(file, "utf8").includes(text)) bad.push(`${file} lost a mainnet guard (${why}): expected ${JSON.stringify(text)}`);
}

if (bad.length) {
  console.error("guardrails failed:\n  " + bad.join("\n  "));
  process.exit(1);
}
console.log("guardrails ok");
