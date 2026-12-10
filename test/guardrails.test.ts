// The guardrails are guards too: these tests fail if the checker or the lint rule stops catching violations.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { ESLint } from "eslint";

const CHECKER = path.resolve("scripts/check-scripts.mjs");

/** Run the checker in a throwaway project made of the given files. */
function check(files: Record<string, string>) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sealed-guard-"));
  for (const d of ["src", "scripts", "test"]) fs.mkdirSync(path.join(dir, d));
  for (const [name, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), body);
  }
  const r = spawnSync(process.execPath, [CHECKER], { cwd: dir, encoding: "utf8" });
  return { ok: r.status === 0, err: r.stderr };
}
const pkg = (scripts: Record<string, string>) => JSON.stringify({ scripts });
// Spelled in two pieces so the checker doesn't mistake this test file itself for live code.
const wallet = `import "${"dot" + "env"}/config";\nexport const x = 1;\n`;
const KEY = "PRIVATE" + "_KEY";
const API = "GEMINI_API" + "_KEY";

test("a clean project passes", () => {
  const r = check({ "package.json": pkg({ "live:demo": "tsx scripts/demo.ts", fmt: "node scripts/fmt.mjs" }), "scripts/demo.ts": wallet, "scripts/fmt.mjs": "" });
  assert.equal(r.ok, true, r.err);
});

test("live code behind an unprefixed script is caught, even through an import", () => {
  const r = check({
    "package.json": pkg({ demo: "tsx scripts/demo.ts" }),
    "scripts/demo.ts": 'import { x } from "../src/helper.js";\nconsole.log(x);\n',
    "src/helper.ts": 'export { x } from "./wallet.js";\n',
    "src/wallet.ts": wallet,
  });
  assert.equal(r.ok, false);
  assert.match(r.err, /"demo" reaches live code \(src\/wallet\.ts\)/);
});

test("code that calls fetch counts as live even without dotenv", () => {
  const r = check({ "package.json": pkg({ go: "tsx scripts/go.ts" }), "scripts/go.ts": "await " + "fetch" + "('https://example.org');\n" });
  assert.match(r.err, /"go" reaches live code/);
});

test("a script naming a missing file is caught", () => {
  assert.match(check({ "package.json": pkg({ go: "tsx src/nope.ts" }) }).err, /does not exist/);
});

test("an offline test that reaches live code is caught", () => {
  const r = check({ "package.json": pkg({}), "test/a.test.ts": 'import "../src/wallet.js";\n', "src/wallet.ts": wallet });
  assert.match(r.err, /test\/a\.test\.ts reaches live code/);
});

test("a workflow that runs live code is caught", () => {
  for (const run of ["pnpm deploy:testnet", "pnpm -s live:parity", "pnpm viva reconcile", "npx tsx scripts/deploy.ts"]) {
    const r = check({ "package.json": pkg({}), ".github/workflows/ci.yml": `steps:\n  - run: ${run}\n` });
    assert.match(r.err, /CI must not run live code/, run);
  }
});

test("code that opens a .env file is caught; .env.example is fine", () => {
  const read = (f: string) => `import fs from "node:fs";\nfs.readFileSync("${f}", "utf8");\n`;
  assert.match(check({ "package.json": pkg({}), "src/a.ts": read(".env") }).err, /opens a \.env file/);
  assert.equal(check({ "package.json": pkg({}), "src/a.ts": read(".env.example") }).ok, true);
});

test("lint rejects reading a secret from the environment outside src/chain.ts", async () => {
  const eslint = new ESLint();
  const count = async (code: string, filePath: string) =>
    (await eslint.lintText(code, { filePath }))[0]!.messages.filter((m) => m.ruleId === "no-restricted-syntax").length;
  for (const code of [
    `export const k = process.env.${KEY};\n`,
    `export const k = process.env.${API};\n`,
    "export const k = (n: string) => process.env[n];\n",
    "const { HOME } = process.env;\nexport const h = HOME;\n",
  ]) {
    assert.equal(await count(code, "src/other.ts"), 1, code);
    assert.equal(await count(code, "src/chain.ts"), 0, code);
  }
  assert.equal(await count("export const r = process.env.ARC_RPC;\n", "src/other.ts"), 0);
});

test("the wiring that tests can't reach by calling: send-once client and deploy refusals", () => {
  const chain = fs.readFileSync("src/chain.ts", "utf8");
  assert.match(chain, /const sendOnceClient = create\w+\(\{ chain, transport: http\(RPC, SEND_ONCE_TRANSPORT\) \}\)/);
  assert.equal((chain.match(/sendRawTransaction/g) ?? []).length, (chain.match(/sendOnceClient\.sendRawTransaction/g) ?? []).length, "every submit goes through the send-once client");
  const deploy = fs.readFileSync("scripts/deploy.ts", "utf8");
  for (const kind of ["refuse-pinned", "refuse-open", "refuse-incomplete"]) {
    assert.match(deploy, new RegExp(`case "${kind}":\\s*refuse\\(`), kind);
  }
});
