// Run one whole round on Arc testnet from a config file: fund wallets, create, seal, enter, open keys, open
// entries, finalize, claim. Waits on the chain's clock between phases. Spends testnet USDC, SUI and WAL.
// Usage: pnpm live:round exams/demo/smoke.json [--round N]   (mainnet: pnpm live:round-mainnet ...)
// With --round N it resumes that round instead of creating a new one: every step checks the chain first and
// skips what is already done, and a sealed key or committed entry reuses its saved salt.

import fs from "node:fs";
import { formatUnits, parseUnits, type Account } from "viem";
import { addressUrl, chainNow, NETWORK, transferUsdc, txUrl, usdcBalance, USDC_DECIMALS } from "../src/chain.js";
import { errorInfo, log } from "../src/log.js";
import type { AuthoredSection } from "../src/exam.js";
import * as round from "../src/round.js";
import { gemini } from "../src/solvers/gemini.js";
import { scripted } from "../src/solvers/scripted.js";
import { account, ensureWallet } from "../src/wallets.js";

interface Config {
  prize: string;
  stake: string;
  bond: string;
  seconds: { assemble: number; commit: number; key: number; reveal: number };
  panel: { wallet: string; exam: string; fund: string }[];
  /** Each entrant answers from a fixed sheet (answers) or with a Gemini model (model). */
  entrants: { wallet: string; answers?: string; model?: string; fund: string }[];
}

const cfg = JSON.parse(fs.readFileSync(process.argv[2] ?? "exams/demo/smoke.json", "utf8")) as Config;
const resumeAt = process.argv.indexOf("--round");
let roundId: bigint | undefined = resumeAt > 0 ? BigInt(process.argv[resumeAt + 1]!) : undefined;
let current = "start";
const usdc = (s: string) => parseUnits(s, USDC_DECIMALS);
const show = (v: bigint) => `${formatUnits(v, USDC_DECIMALS)} USDC`;
const step = (s: string) => console.log(`\n== ${s}`);

async function waitUntil(t: bigint, why: string): Promise<void> {
  for (;;) {
    const now = await chainNow();
    if (now >= t) return;
    const left = Number(t - now);
    console.log(`   waiting ${left}s for ${why}`);
    await new Promise((r) => setTimeout(r, Math.min(left, 20) * 1000 + 1000));
  }
}

async function topUp(name: string, want: bigint): Promise<Account> {
  const a = account(name === "main" ? "main" : (ensureWallet(name), name));
  const have = await usdcBalance(a.address);
  if (have < want) {
    const tx = await transferUsdc(account("main"), a.address, want - have);
    console.log(`   funded ${name} ${addressUrl(a.address)} with ${show(want - have)} ${txUrl(tx)}`);
  }
  return a;
}

async function main(): Promise<void> {
  current = "wallets";
  step("wallets");
  const setters: Account[] = [];
  for (const p of cfg.panel) setters.push(await topUp(p.wallet, usdc(p.fund)));
  const entrants: Account[] = [];
  for (const e of cfg.entrants) entrants.push(await topUp(e.wallet, usdc(e.fund)));
  const sponsor = account("main");

  const authored = cfg.panel.map((p) => JSON.parse(fs.readFileSync(p.exam, "utf8")) as AuthoredSection);
  if (roundId === undefined) {
  current = "create";
  step("create");
  const { roundId: id, tx } = await round.createRound(sponsor, {
    prize: usdc(cfg.prize),
    stake: usdc(cfg.stake),
    bond: usdc(cfg.bond),
    setters: setters.map((s) => s.address),
    questionCounts: authored.map((a) => a.questions.length),
    assembleSeconds: cfg.seconds.assemble,
    commitSeconds: cfg.seconds.commit,
    keySeconds: cfg.seconds.key,
    revealSeconds: cfg.seconds.reveal,
  });
  roundId = id;
  console.log(`   round ${roundId} ${txUrl(tx)}`);
  } else {
    step(`resuming round ${roundId}`);
}
const rid = roundId;

current = "seal";
step("seal");
for (const [i, s] of setters.entries()) {
  const r = await round.sealSection(s, rid, authored[i]!);
  console.log(`   section ${r.section} by ${cfg.panel[i]!.wallet}: questions ${r.questionsBlobId} ${txUrl(r.tx)}`);
}

current = "enter";
step("enter");
let s = await round.status(rid);
for (const [i, e] of entrants.entries()) {
  if (s.phase !== "commit") break;
  const c = cfg.entrants[i]!;
  let solver;
  if (c.model) solver = gemini(c.model);
  else {
    const file = JSON.parse(fs.readFileSync(c.answers!, "utf8")) as { model: string; answers: string[] };
    solver = scripted(file.model, file.answers);
  }
  const r = await round.enter(e, rid, solver);
  console.log(`   ${c.wallet} (${solver.model}) committed ${txUrl(r.tx)}${r.resumed ? " (resumed)" : ""}`);
  console.log(`     answers: ${r.answers.map((a) => a || "(blank)").join(", ")}`);
  for (const p of r.problems) console.log(`     note: ${p}`);
  s = await round.status(rid);
}

s = await round.status(rid);
await waitUntil(s.round.commitDeadline, "entries to close");

current = "open keys";
step("open keys");
for (const [i, st] of setters.entries()) {
  const r = await round.openKey(st, rid);
  console.log(`   section ${r.section} by ${cfg.panel[i]!.wallet}: reasons ${r.reasonsBlobId} ${txUrl(r.tx)}`);
}

current = "open entries";
step("open entries");
for (const [i, e] of entrants.entries()) {
  const r = await round.openEntry(e, rid);
  console.log(`   ${cfg.entrants[i]!.wallet} scored ${r.score}: transcript ${r.transcriptBlobId} ${txUrl(r.tx)}`);
}

current = "finalize";
step("finalize");
s = await round.status(rid);
if (s.phase === "finalized") console.log("   already finalized");
else {
  if (s.phase !== "ready-to-finalize") await waitUntil(s.round.revealDeadline, "the reveal window to close");
  console.log(`   ${txUrl(await round.finalize(sponsor, rid))}`);
}

current = "claim";
step("claim");
for (const [name, who] of [["main", sponsor], ...cfg.panel.map((p, i) => [p.wallet, setters[i]!]), ...cfg.entrants.map((e, i) => [e.wallet, entrants[i]!])] as [string, Account][]) {
  const r = await round.claim(who, rid);
  console.log(`   ${name}: ${r ? `${show(r.amount)} ${txUrl(r.tx)}` : "nothing owed"}`);
}

s = await round.status(rid);
console.log(`\nround ${roundId}: ${s.phase}, best score ${s.round.bestScore}/${s.round.questionCount}, ${s.round.winners} winner(s)`);
}

try {
  await main();
} catch (err) {
  log("error", "live round stopped", { roundId: roundId?.toString(), step: current, ...errorInfo(err) });
  console.error(`
stopped at "${current}": ${errorInfo(err).errorMessage}`);
  if (roundId !== undefined) {
    const main = NETWORK.name === "mainnet";
    console.error(`resume with:  pnpm ${main ? "live:round-mainnet" : "live:round"} ${process.argv[2] ?? "exams/demo/smoke.json"} --round ${roundId}`);
    console.error(`or, if the panel never finished sealing, after the assembly deadline:  pnpm ${main ? "live:mainnet" : "viva"} cancel --round ${roundId}`);
  }
  process.exitCode = 1;
}
