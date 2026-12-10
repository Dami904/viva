// Guardrails that fail the build instead of living in a document.
//
// 1. A package script whose code can reach a wallet, an API key or the chain (directly or through any import)
//    must be named live:* or deploy:*. The one exception is `viva`, the user-facing CLI.
// 2. Every script file a package script names must exist.
// 3. The offline tests can never reach such code.
// 4. No workflow runs a live:, deploy: or viva script.
// 5. No code opens a .env file itself (programs load it through dotenv), and no test touches private/.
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
  const m = /pnpm\s+(?:run\s+|-s\s+)*((?:live|deploy):[\w:-]+|viva)\b|((?:tsx|node)\s+\S*(?:deploy|live-|cli)\S*)/.exec(src);
  if (m) bad.push(`${wf}/${f} runs "${m[1] ?? m[2]}"; CI must not run live code`);
}

const walk = (dir) =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
for (const f of ["src", "scripts", "test"].flatMap(walk).filter((f) => /\.(ts|mjs|js)$/.test(f))) {
  if (f === "scripts/check-scripts.mjs") continue;
  if (/(readFile|readFileSync|createReadStream|openSync|env-file)[^\n]*\.env(?!\.example)\b/.test(fs.readFileSync(f, "utf8"))) bad.push(`${f} opens a .env file; only dotenv may`);
}

if (bad.length) {
  console.error("guardrails failed:\n  " + bad.join("\n  "));
  process.exit(1);
}
console.log("guardrails ok");
