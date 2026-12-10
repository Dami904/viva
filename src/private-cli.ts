// `pnpm viva private <step>`: the commands of a private round (contracts/src/PrivateExam.sol).
// The order of a round: committee-prepare (each member) -> create (sponsor) -> register (entrants) ->
// seal (setters) -> enter (entrants) -> post-key (setters) + open (entrants) -> score (each member) ->
// submit (anyone) -> claim (everyone). `status` shows where a round is.

import fs from "node:fs";
import path from "node:path";
import { formatUnits, parseUnits, toHex, type Hex } from "viem";
import { txUrl, USDC_DECIMALS } from "./chain.js";
import { memberSecrets, prepareMember, signAsMember } from "./committee-member.js";
import type { AuthoredSection } from "./exam.js";
import { sealedHome } from "./journal.js";
import type { MemberSignature, ScoredRound } from "./private-round-ops.js";
import * as pr from "./private-round.js";
import { gemini } from "./solvers/gemini.js";
import { scripted } from "./solvers/scripted.js";
import { account, ensureWallet } from "./wallets.js";

const argv = process.argv.slice(4);
const flag = (name: string) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? argv[i + 1] : undefined;
};
const need = (name: string) => {
  const v = flag(name);
  if (!v) throw new Error(`missing --${name}`);
  return v;
};
const roundId = () => BigInt(need("round"));
const usdc = (s: string) => parseUnits(s, USDC_DECIMALS);
const show = (v: bigint) => `${formatUnits(v, USDC_DECIMALS)} USDC`;
const memberDir = (name: string) => {
  if (!/^[a-z0-9_-]{1,32}$/i.test(name)) throw new Error("a member name is 1-32 letters, digits, - or _");
  return path.join(sealedHome(), "committee", name);
};
const writeOut = (file: string, value: unknown) => {
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + "\n", { flag: "wx" }); // never overwrite someone's file
  return file;
};

/** What a member hands the sponsor: public only. */
interface MemberCard {
  member: string;
  label: Hex;
  commitment: Hex;
  kemPublicKey: Hex;
}

export const privateCommands: Record<string, { help: string; run: () => Promise<number> }> = {
  "committee-prepare": {
    help: "--as <member> [--out card.json]   make this member's keys for one round; give the card to the sponsor",
    run: async () => {
      const name = need("as");
      const chosen = flag("out");
      if (chosen && fs.existsSync(chosen)) throw new Error(`${chosen} already exists; pick another --out (no keys were made)`);
      const p = prepareMember(memberDir(name));
      console.log(`label ${p.label} (keys saved before the card is written)`);
      const card: MemberCard = { member: name, label: p.label, commitment: p.commitment, kemPublicKey: toHex(p.kemPublicKey) };
      const out = writeOut(chosen ?? `committee-${name}-${p.label.slice(2, 10)}.json`, card);
      console.log(`${name}: keys saved under ${memberDir(name)}; card for the sponsor: ${out}`);
      return 0;
    },
  },
  create: {
    help: "--panel alice:3,bob:2 --committee a.json,b.json,c.json --prize 1 --stake 0.1 [--bond 0.2] [--threshold k] [--register 600 --seal 600 --commit 900 --open 600 --result 900] [--sponsor main]",
    run: async () => {
      const panel = need("panel").split(",").map((p) => {
        const [name, n] = p.split(":");
        return { address: ensureWallet(name!), count: Number(n) };
      });
      const cards = need("committee").split(",").map((f) => JSON.parse(fs.readFileSync(f, "utf8")) as MemberCard);
      const r = await pr.createRoundOrExplain(account(flag("sponsor") ?? "main"), {
        prize: usdc(need("prize")),
        stake: usdc(need("stake")),
        bond: usdc(flag("bond") ?? "0"),
        setters: panel.map((p) => p.address),
        questionCounts: panel.map((p) => p.count),
        committee: cards.map((c) => ({ commitment: c.commitment, kemPublicKey: new Uint8Array(Buffer.from(c.kemPublicKey.slice(2), "hex")) })),
        ...(flag("threshold") ? { threshold: Number(flag("threshold")) } : {}),
        registerSeconds: Number(flag("register") ?? 600),
        sealSeconds: Number(flag("seal") ?? 600),
        commitSeconds: Number(flag("commit") ?? 900),
        openSeconds: Number(flag("open") ?? 600),
        resultSeconds: Number(flag("result") ?? 900),
      });
      console.log(`private round ${r.roundId} created ${txUrl(r.tx)}`);
      console.log(`committee, in member order: ${cards.map((c, i) => `${i}=${c.member}`).join(" ")}`);
      return 0;
    },
  },
  register: {
    help: "--round N --as <entrant> [--sui 0x...]   make a post-quantum key (saved first), register it and stake",
    run: async () => {
      const r = await pr.register(account(need("as")), roundId(), flag("sui") ?? "");
      console.log(`registered with key ${r.publicKeyHash} ${txUrl(r.tx)}`);
      return 0;
    },
  },
  seal: {
    help: "--round N --as <setter> --exam exams/demo/section-0.json   encrypt the questions to every entrant and the committee, seal the key, post the bond",
    run: async () => {
      const exam = JSON.parse(fs.readFileSync(need("exam"), "utf8")) as AuthoredSection;
      const r = await pr.sealSection(account(need("as")), roundId(), exam);
      console.log(`section ${r.section} sealed; questions encrypted to ${r.recipients || "the saved"} recipients in ${r.blobId} ${txUrl(r.tx)}`);
      return 0;
    },
  },
  enter: {
    help: "--round N --as <entrant> [--model <gemini model> | --answers file.json]   decrypt the questions, solve, commit",
    run: async () => {
      const model = flag("model") ?? (flag("answers") ? undefined : process.env.GEMINI_MODEL);
      let solver;
      if (model) solver = gemini(model);
      else {
        const file = JSON.parse(fs.readFileSync(need("answers"), "utf8")) as { model: string; answers: string[] };
        solver = scripted(file.model, file.answers);
      }
      const r = await pr.enter(account(need("as")), roundId(), solver);
      console.log(`committed ${r.answers.length} answers (they stay private) ${txUrl(r.tx)}`);
      for (const p of r.problems) console.log(`  note: ${p}`);
      return 0;
    },
  },
  "post-key": {
    help: "--round N --as <setter>   after the commit deadline: send the key to the committee alone",
    run: async () => {
      const r = await pr.postKey(account(need("as")), roundId());
      console.log(`section ${r.section} key posted in ${r.blobId} ${txUrl(r.tx)}`);
      return 0;
    },
  },
  open: {
    help: "--round N --as <entrant>   after the commit deadline: send your answers to the committee alone",
    run: async () => {
      const r = await pr.postOpening(account(need("as")), roundId());
      console.log(`opening posted in ${r.blobId} ${txUrl(r.tx)}`);
      return 0;
    },
  },
  score: {
    help: "--round N --as <member> --card card.json   decrypt and check every key and opening, score, sign once; writes result and signature files",
    run: async () => {
      const id = roundId();
      const dir = memberDir(need("as"));
      const card = JSON.parse(fs.readFileSync(need("card"), "utf8")) as MemberCard;
      const secrets = memberSecrets(dir, card.label);
      const member = (await pr.getCommittee(id)).findIndex((c) => c.toLowerCase() === secrets.commitment.toLowerCase());
      if (member < 0) throw new Error(`this member's key for ${card.label} is not on round ${id}'s committee`);
      const result = await pr.scoreRound(id, member, secrets.kem);
      console.log(`scores ${result.scores.join(", ")}  keys ok ${result.keyOkBits}  openings ok ${result.openedOkBits}`);
      for (const why of result.refused) console.log(`  refused: ${why}`);
      const sig = signAsMember(dir, card.label, result.digest);
      const ms: MemberSignature = { roundId: id.toString(), member, digest: result.digest, ...sig };
      const resultFile = path.join(dir, `result-${id}.json`);
      if (!fs.existsSync(resultFile)) writeOut(resultFile, result);
      console.log(`result ${resultFile}`);
      console.log(`signature ${writeOut(path.join(dir, `signature-${id}-m${member}-${Date.now()}.json`), ms)}`);
      return 0;
    },
  },
  submit: {
    help: "--round N --result result.json --sigs s1.json,s2.json [--as main]   send the result with a majority's signatures (each checked first)",
    run: async () => {
      const result = JSON.parse(fs.readFileSync(need("result"), "utf8")) as ScoredRound;
      const sigs = need("sigs").split(",").map((f) => JSON.parse(fs.readFileSync(f, "utf8")) as MemberSignature);
      const r = await pr.submitResult(account(flag("as") ?? "main"), roundId(), result, sigs);
      console.log(`result accepted ${txUrl(r.tx)}`);
      return 0;
    },
  },
  cancel: {
    help: "--round N [--as main]   cancel a round that missed a deadline; everyone is refunded",
    run: async () => {
      const r = await pr.cancel(account(flag("as") ?? "main"), roundId());
      console.log(`cancelled ${txUrl(r.transactionHash)}`);
      return 0;
    },
  },
  claim: {
    help: "--round N --as <name>   collect everything this wallet is owed",
    run: async () => {
      const r = await pr.claim(account(need("as")), roundId());
      console.log(r ? `claimed ${show(r.amount)} ${txUrl(r.tx)}` : "nothing to claim");
      return 0;
    },
  },
  status: {
    help: "--round N   the round's state, entrants and scores",
    run: async () => {
      const id = roundId();
      const r = await pr.getRound(id);
      for (const [k, v] of Object.entries(r)) console.log(`${k.padEnd(16)} ${typeof v === "bigint" ? v.toString() : String(v)}`);
      const who = await pr.getEntrants(id);
      const scores = r.finalized ? await pr.getScores(id) : [];
      for (const [i, a] of who.entries()) console.log(`entrant ${i} ${a}${r.finalized ? ` score ${scores[i]}` : ""}`);
      return 0;
    },
  },
};

export function privateUsage(): string {
  return Object.entries(privateCommands)
    .map(([n, c]) => `  private ${n.padEnd(18)} ${c.help}`)
    .join("\n");
}


