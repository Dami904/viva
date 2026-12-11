// The `viva` command line. Run with `pnpm viva <command>`. See README.md.

import fs from "node:fs";
import { formatUnits, parseUnits } from "viem";
import { abandon, addressUrl, rebroadcast, reconcile, sweepUsdc, transferUsdc, txUrl, usdcBalance, USDC_DECIMALS } from "./chain.js";
import { canonicalize } from "./core.js";
import type { AuthoredSection } from "./exam.js";
import { parseBundle } from "./bundle.js";
import { exportBundle, restoreBundle, verifyBundle } from "./evidence.js";
import { runVerify } from "./verify-cli.js";
import { readJournal, type JournalRecord } from "./journal.js";
import { errorInfo, log } from "./log.js";
import * as round from "./round.js";
import { gemini } from "./solvers/gemini.js";
import { scripted } from "./solvers/scripted.js";
import { account, ensureWallet, listWallets, newWallet } from "./wallets.js";

const argv = process.argv.slice(3);
const positional = argv.filter((a, i) => !a.startsWith("--") && !argv[i - 1]?.startsWith("--"));
function flag(name: string): string | undefined {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
}
function need(name: string): string {
  const v = flag(name);
  if (!v) throw new Error(`missing --${name}`);
  return v;
}
const roundId = () => BigInt(need("round"));
const usdc = (s: string) => parseUnits(s, USDC_DECIMALS);
const show = (v: bigint) => `${formatUnits(v, USDC_DECIMALS)} USDC`;
const time = (t: bigint) => (t === 0n ? "-" : new Date(Number(t) * 1000).toISOString().replace(".000Z", "Z"));

const line = (r: JournalRecord) =>
  [r.id, r.status.padEnd(9), r.action.padEnd(12), r.from, r.hash ?? "(no hash)", r.reason ? `- ${r.reason}` : ""].join(" ").trimEnd();

const commands: Record<string, { help: string; run: () => Promise<number> }> = {
  "wallet": {
    help: "new <name> | list | fund <name> <usdc> | sweep <name>   local wallets for setters and entrants (sweep sends all but the fee back to main)",
    run: async () => {
      const [sub, name, amount] = positional;
      if (sub === "new") console.log(`${name} ${newWallet(name ?? "")}`);
      else if (sub === "fund") {
        if (!name || !amount) throw new Error("usage: wallet fund <name> <usdc>");
        const to = ensureWallet(name);
        const tx = await transferUsdc(account("main"), to, usdc(amount));
        console.log(`sent ${amount} USDC to ${name} (${to}) ${txUrl(tx)}`);
      } else if (sub === "sweep") {
        if (!name || name === "main") throw new Error("usage: wallet sweep <name>   (any wallet but main)");
        const r = await sweepUsdc(account(name), account("main").address);
        console.log(r ? `swept ${show(r.amount)} from ${name} to main ${txUrl(r.tx)}` : `${name} holds no more than the fee; nothing sent`);
      } else {
        for (const w of [{ name: "main", address: account("main").address }, ...listWallets()]) {
          console.log(`${w.name.padEnd(10)} ${w.address} ${show(await usdcBalance(w.address))}`);
        }
      }
      return 0;
    },
  },
  create: {
    help: "--panel alice:3,bob:2 --prize 1 --stake 0.1 --bond 0.2 [--sponsor main] [--assemble 1800 --commit 600 --key 600 --reveal 900]",
    run: async () => {
      const panel = need("panel").split(",").map((p) => {
        const [name, n] = p.split(":");
        return { address: ensureWallet(name!), count: Number(n) };
      });
      const r = await round.createRound(account(flag("sponsor") ?? "main"), {
        prize: usdc(need("prize")),
        stake: usdc(need("stake")),
        bond: usdc(flag("bond") ?? "0"),
        setters: panel.map((p) => p.address),
        questionCounts: panel.map((p) => p.count),
        assembleSeconds: Number(flag("assemble") ?? 1800),
        commitSeconds: Number(flag("commit") ?? 600),
        keySeconds: Number(flag("key") ?? 600),
        revealSeconds: Number(flag("reveal") ?? 900),
      });
      console.log(`round ${r.roundId} created ${txUrl(r.tx)}`);
      return 0;
    },
  },
  seal: {
    help: "--round N --as <setter> --exam exams/demo/section-0.json   upload questions, seal the key, post the bond",
    run: async () => {
      const authored = JSON.parse(fs.readFileSync(need("exam"), "utf8")) as AuthoredSection;
      const r = await round.sealSection(account(need("as")), roundId(), authored);
      console.log(`section ${r.section} sealed; questions on Walrus as ${r.questionsBlobId} ${txUrl(r.tx)}`);
      return 0;
    },
  },
  questions: {
    help: "--round N   print the questions, fetched from Walrus and checked against Arc",
    run: async () => {
      (await round.fetchQuestions(roundId())).forEach((q, i) => console.log(`${i + 1}. [${q.type}${q.unit ? `, ${q.unit}` : ""}] ${q.prompt}`));
      return 0;
    },
  },
  enter: {
    help: "--round N --as <entrant> [--model <gemini model id> | --answers file.json]   solve and commit (model defaults to GEMINI_MODEL); nothing about the answers goes on-chain",
    run: async () => {
      const model = flag("model") ?? (flag("answers") ? undefined : process.env.GEMINI_MODEL);
      let solver;
      if (model) solver = gemini(model);
      else {
        const file = JSON.parse(fs.readFileSync(need("answers"), "utf8")) as { model: string; answers: string[] };
        solver = scripted(file.model, file.answers);
      }
      const r = await round.enter(account(need("as")), roundId(), solver);
      if (r.resumed) console.log("resumed the saved entry (the model was not asked again)");
      console.log(`committed: ${r.answers.map((a) => a || "(blank)").join(", ")} ${txUrl(r.tx)}`);
      for (const p of r.problems) console.log(`  note: ${p}`);
      return 0;
    },
  },
  solve: {
    help: "--round N [--model <gemini model id>]   have a model answer a round's questions and print them; sends nothing",
    run: async () => {
      const model = flag("model") ?? process.env.GEMINI_MODEL;
      if (!model) throw new Error("missing --model (or GEMINI_MODEL in .env)");
      const questions = await round.fetchQuestions(roundId());
      const solved = await gemini(model).solve(questions);
      const raw = Array.isArray(solved) ? solved : solved.answers;
      const notes = Array.isArray(solved) ? [] : solved.notes;
      questions.forEach((q, i) => {
        const c = canonicalize(raw[i]!);
        console.log(`${i + 1}. ${q.prompt}
   ${model}: ${JSON.stringify(raw[i])} -> ${c.canonical || "(blank)"}${c.problem ? `  (${c.problem})` : ""}${notes[i] ? `  [${notes[i]}]` : ""}`);
      });
      return 0;
    },
  },
  "open-key": {
    help: "--round N --as <setter>   publish reasons on Walrus and open the key",
    run: async () => {
      const r = await round.openKey(account(need("as")), roundId());
      console.log(`section ${r.section} key opened; reasons on Walrus as ${r.reasonsBlobId} ${txUrl(r.tx)}`);
      return 0;
    },
  },
  open: {
    help: "--round N --as <entrant>   publish the transcript on Walrus and open the answers",
    run: async () => {
      const r = await round.openEntry(account(need("as")), roundId());
      console.log(`opened, score ${r.score}; transcript on Walrus as ${r.transcriptBlobId} ${txUrl(r.tx)}`);
      return 0;
    },
  },
  finalize: {
    help: "--round N [--as main]",
    run: async () => {
      console.log(`finalized ${txUrl(await round.finalize(account(flag("as") ?? "main"), roundId()))}`);
      return 0;
    },
  },
  cancel: {
    help: "--round N [--as main]   only when the panel didn't all seal in time",
    run: async () => {
      console.log(`cancelled ${txUrl(await round.cancel(account(flag("as") ?? "main"), roundId()))}`);
      return 0;
    },
  },
  claim: {
    help: "--round N --as <name>   withdraw whatever this wallet is owed",
    run: async () => {
      const r = await round.claim(account(need("as")), roundId());
      console.log(r ? `claimed ${show(r.amount)} ${txUrl(r.tx)}` : "nothing to claim");
      return 0;
    },
  },
  status: {
    help: "--round N",
    run: async () => {
      const s = await round.status(roundId());
      const r = s.round;
      console.log(`round ${s.roundId}: ${s.phase} (chain time ${time(s.now)})`);
      console.log(`  sponsor ${r.sponsor}  prize ${show(r.prize)}  stake ${show(r.stake)}  bond ${show(r.bond)}`);
      console.log(`  deadlines: assemble ${time(r.assembleDeadline)}  commit ${time(r.commitDeadline)}  keys ${time(r.keyDeadline)}  reveal ${time(r.revealDeadline)}`);
      console.log(`  entrants ${r.entrants}, opened ${r.revealed}, best score ${r.bestScore}/${r.questionCount}, winners ${r.winners}`);
      s.sections.forEach((x, i) =>
        console.log(`  section ${i}: ${addressUrl(x.setter)} ${x.questionCount} q, ${x.isSealed ? "sealed" : "not sealed"}, ${x.keyRevealed ? "key open" : "key closed"}`),
      );
      return 0;
    },
  },
  reconcile: {
    help: "settle every transaction whose outcome is open, by asking the chain",
    run: async () => {
      const looked = await reconcile();
      if (looked.length === 0) console.log("nothing to reconcile: no open transactions");
      for (const r of looked) console.log(line(r));
      const open = looked.filter((r) => r.status !== "CONFIRMED" && r.status !== "FAILED");
      if (open.length) console.log(`${open.length} still open. Wait a few minutes and run this again. Do not re-send.`);
      return open.length ? 2 : 0;
    },
  },
  rebroadcast: {
    help: "<id>   re-send a stuck transaction's own signed bytes (cannot execute twice), then reconcile",
    run: async () => {
      const id = positional[0];
      if (!id) throw new Error("missing the journal id");
      const r = await rebroadcast(id);
      console.log(`re-sent ${r.hash}. Run \`pnpm viva reconcile\` in a minute.`);
      return 0;
    },
  },
  abandon: {
    help: "<id> <reason> [--could-still-mine]   mark a transaction that will never settle as FAILED",
    run: async () => {
      const [id, ...why] = argv.filter((a) => a !== "--could-still-mine");
      if (!id) throw new Error("missing the journal id");
      const force = argv.includes("--could-still-mine");
      const r = await abandon(id, why.join(" "), force);
      console.log(line(r));
      if (force) console.log("Abandoned although it could still be mined. A new transaction from this wallet may run alongside it.");
      return 0;
    },
  },
  journal: {
    help: "list every recorded transaction (reads the local journal only)",
    run: async () => {
      const all = readJournal();
      if (all.length === 0) console.log("the journal is empty");
      for (const r of all) console.log(line(r));
      return 0;
    },
  },
  export: {
    help: "--round N [--out file]   write everything public about a round, with copies of its stored files, to one bundle",
    run: async () => {
      const id = roundId();
      const out = flag("out") ?? `round-${id}.bundle.json`;
      const b = await exportBundle(id);
      fs.writeFileSync(out, JSON.stringify(b, null, 2) + "\n");
      console.log(`${out}: round ${id} as of block ${b.asOfBlock}, ${b.entries.length} entries, ${Object.keys(b.blobs).length} stored files`);
      return 0;
    },
  },
  restore: {
    help: "<bundle.json> [--yes]   re-upload the bundle's stored files that Walrus has lost (dry run without --yes; uploads cost WAL)",
    run: async () => {
      const file = positional[0];
      if (!file) throw new Error("usage: restore <bundle.json> [--yes]");
      const b = parseBundle(fs.readFileSync(file, "utf8"));
      const lines = await restoreBundle(b, { apply: argv.includes("--yes") });
      for (const l of lines) console.log(`${l.status.padEnd(24)} ${l.what}  ${l.blobId}${l.newId ? ` -> ${l.newId}` : ""}`);
      if (lines.some((l) => l.status === "would-restore")) console.log("\nrun again with --yes to upload these");
      return lines.some((l) => ["restored-under-other-id", "bad-copy", "no-copy", "wrong-on-walrus", "unreachable"].includes(l.status)) ? 1 : 0;
    },
  },
  archive: {
    help: "<bundle.json> [--epochs n]   publish a round's bundle to the rounds collection of Viva's Morse publication (sends nothing if it's already there)",
    run: async () => {
      const file = positional[0];
      if (!file) throw new Error("usage: archive <bundle.json>");
      const { archive } = await import("./archive-live.js");
      const r = await archive(file, fs.readFileSync(file, "utf8"), flag("epochs"));
      const where = r.entryId !== undefined ? ` as entry ${r.entryId}, revision ${r.revision}` : "";
      const said = { added: `added${where}`, revised: `revised${where}`, unchanged: `already archived${where} with these bytes; nothing sent`, "sent-unconfirmed": "sent, but not visible on Sui yet. Run again later: it checks before sending anything" }[r.status];
      console.log(`${r.name}: ${said}${r.digest ? ` (Sui digest ${r.digest})` : ""}`);
      return r.status === "sent-unconfirmed" ? 2 : 0;
    },
  },
  private: {
    help: "<step> ...   a private round (questions and answers hidden; post-quantum). `pnpm viva private` lists the steps",
    run: async () => {
      const { privateCommands, privateUsage } = await import("./private-cli.js");
      const step = privateCommands[positional[0] ?? ""];
      if (!step) {
        console.log(`usage: pnpm viva private <step>

${privateUsage()}`);
        return positional[0] ? 1 : 0;
      }
      return step.run();
    },
  },
  verify: {
    help: "<bundle.json>   check a bundle against its own rules, Arc and Walrus. Exit 0 VERIFIED, 1 REFUSED, 2 CAN'T CERTIFY, 3 could not run",
    run: async () => {
      const file = positional[0];
      if (!file) throw new Error("usage: verify <bundle.json>");
      return runVerify(file, verifyBundle);
    },
  },
};

// Set the exit code and let the process end by itself. Calling process.exit() while HTTP keep-alive sockets
// are closing crashes Node on Windows (a libuv assertion).
async function main(command: { run: () => Promise<number> }, name: string): Promise<void> {
  try {
    process.exitCode = await command.run();
  } catch (err) {
    log("error", `${name} failed`, errorInfo(err));
    console.error(`${name} failed: ${errorInfo(err).errorMessage}`);
    process.exitCode = 1;
  }
}

const name = process.argv[2];
const command = name ? commands[name] : undefined;
if (!name || !command) {
  console.log("usage: pnpm viva <command>\n");
  for (const [n, c] of Object.entries(commands)) console.log(`  ${n.padEnd(12)} ${c.help}`);
  process.exitCode = name ? 1 : 0;
} else {
  await main(command, name);
}
