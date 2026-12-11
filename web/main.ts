// Viva's landing page, round viewer and in-browser verifier. It runs the same verifier as `pnpm viva verify`
// (src/verify.ts), reading Arc and Walrus straight from the browser: no server of ours sits in between.
//
// Everything in a bundle (questions, model output, names) was written by someone else, so it is only ever put on
// the page as text, never as HTML.

import { createPublicClient, formatUnits, http, type PublicClient } from "viem";
import { classifyBlobResponse, type BlobResult } from "../src/blob.js";
import { fromBase64, parseBundle, type Bundle } from "../src/bundle.js";
import { exportWith, verifyWith } from "../src/chain-reader.js";
import { CHEATS, type Cheat } from "../src/cheats.js";
import { formatNumber, score, type KeyItem } from "../src/core.js";
import { keyFromJson, type PublicSection } from "../src/exam.js";
import type { Code, Report } from "../src/verify.js";
import { makeLive, roundLabel, SITE_NETS, siteNetFor, type SiteNet } from "./networks.js";
import { ENTRANT_GAS_RESERVE } from "../src/gas.js";
import { mergeOpenReads, readOpenRounds, type NetRead, type OpenRound } from "./open-rounds.js";
import { listArchive, readBlobIds, type ArchiveEntry } from "../src/archive.js";
import { fetchGql } from "../src/archive-gql.js";
import { loadArchive, mergeArchive, roundKey, SITE_ARCHIVE } from "./archive-site.js";

// One client and one cache per network (see makeLive).
const on = makeLive((n) => createPublicClient({ chain: n.chain, transport: http(n.rpc) }) as unknown as PublicClient);
const netOf = (b: unknown) => siteNetFor((b as { chainId?: unknown } | null)?.chainId);
/** Check a bundle on the network it names, with that network's pins. */
function check(b: unknown): Promise<Report> {
  const n = netOf(b);
  const { client, cache } = on(n);
  return verifyWith(client, n.pin, b, fetchBlobOn(n), cache, n.retired);
}

// ── DOM helpers: text only ──

type Child = Node | string | null | undefined | false;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, string> = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  for (const k of kids) if (k !== null && k !== undefined && k !== false) el.append(typeof k === "string" ? document.createTextNode(k) : k);
  return el;
}
const link = (href: string, text: string) => h("a", { href, target: "_blank", rel: "noopener noreferrer" }, text);
const short = (s: string, n = 6) => (s.length > 2 * n + 3 ? `${s.slice(0, n + 2)}…${s.slice(-n)}` : s);
const addr = (n: SiteNet, a: string) => link(`${n.explorer}/address/${a}`, short(a));
const tx = (n: SiteNet, t: string) => link(`${n.explorer}/tx/${t}`, short(t));
const blob = (n: SiteNet, id: string) => link(`${n.aggregator}/v1/blobs/${encodeURIComponent(id)}`, short(id, 5));
const usdc = (v: string | bigint) => `${formatUnits(BigInt(v), 6)} USDC`;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

// ── Walrus from the browser ──

const fetchBlobOn = (n: SiteNet) => async (id: string): Promise<BlobResult> => {
  try {
    const res = await fetch(`${n.aggregator}/v1/blobs/${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(30_000) });
    const bytes = new Uint8Array(await res.arrayBuffer());
    const kind = classifyBlobResponse(res.status, res.status === 200 ? "" : new TextDecoder().decode(bytes));
    return kind === "ok" ? { kind, bytes } : kind === "unavailable" ? { kind, why: `HTTP ${res.status}` } : { kind };
  } catch (err) {
    return { kind: "unavailable", why: (err as Error).message };
  }
};

// ── reading a bundle ──

function decode<T>(b: Bundle, id: string): T | null {
  if (!Object.hasOwn(b.blobs, id)) return null;
  try {
    return JSON.parse(new TextDecoder().decode(fromBase64(b.blobs[id]!))) as T;
  } catch {
    return null;
  }
}
type Transcript = { model: string; items: { rawOutput: string; canonical: string; note?: string }[] };
const modelOf = (b: Bundle, entrant: string) => {
  const e = b.entries.find((x) => x.entrant === entrant)?.opened;
  return (e && decode<Transcript>(b, e.transcriptBlobId)?.model) || short(entrant);
};
const keyRules = (b: Bundle): (KeyItem | null)[] =>
  b.sections.flatMap((s) => (s.opened ? keyFromJson(s.opened.key) : Array<null>(s.questionCount).fill(null)));
const keyText = (k: KeyItem) =>
  k.kind === 1 ? k.accept.join(" | ") : k.tolerance === 0n ? formatNumber(k.value) : `${formatNumber(k.value)} ± ${formatNumber(k.tolerance)}`;
const isRight = (rule: KeyItem | null, a: string) => (rule ? score([rule], [a]) === 1 : false);

// ── verdicts ──

const MEANING = {
  VERIFIED: "Every check ran and held: this is exactly what happened on Arc, and every stored file matches its sealed hash.",
  REFUSED: "This round contradicts its own rules, Arc or Walrus. Something in it was changed.",
  "CAN'T CERTIFY": "A source of evidence could not be read, so no verdict is given. An outage never counts as a pass.",
} as const;
const CLS = { VERIFIED: "ok", REFUSED: "bad", "CAN'T CERTIFY": "unsure" } as const;

function reportView(r: Report, expect?: Code): HTMLElement {
  const caught = expect ? r.findings.find((f) => f.code === expect) : undefined;
  return h("div", { class: `verdict ${CLS[r.verdict]}` },
    h("div", { class: "verdict-head" }, r.verdict),
    h("p", {}, MEANING[r.verdict], r.asOfBlock !== null ? h("span", { class: "muted" }, ` Checked as of Arc block ${r.asOfBlock}.`) : null),
    caught ? h("p", { class: "caught" }, "Caught by ", h("code", {}, caught.code), ".") : null,
    h("ul", { class: "checks" },
      ...r.findings.map((f) => h("li", { class: "fail" }, h("span", { class: "i" }, "✗"), h("span", {}, h("code", {}, f.code), " ", f.detail))),
      ...r.checked.map((c) => h("li", { class: "pass" }, h("span", { class: "i" }, "✓"), h("span", {}, c)))),
    r.warnings.length ? h("details", {}, h("summary", {}, `${r.warnings.length} note(s)`), h("ul", {}, ...r.warnings.map((w) => h("li", {}, w)))) : null,
  );
}
const busyView = (text: string) => h("div", { class: "verdict busy" }, h("p", { class: "busy-dot muted" }, text));

// ── state ──

const rounds: { file: string; bundle: Bundle; morse?: ArchiveEntry }[] = [];
let active = 0;

// ── hero: the latest round as a graded paper, stamped by a live check ──

function renderPaper(b: Bundle, badge: HTMLElement) {
  const rules = keyRules(b);
  const rows = b.entries.filter((e) => e.opened).sort((x, y) => y.opened!.score - x.opened!.score);
  $("hero-paper").replaceChildren(
    h("div", { class: "bar" },
      h("div", {}, h("h3", {}, roundName(b)),
        h("p", { class: "sub" }, `${rules.length} questions · ${b.sections.length} setter${b.sections.length === 1 ? "" : "s"} · ${b.entries.length} models`)),
      badge),
    h("div", { class: "rows" }, ...rows.map((e, n) => h("div", { class: n === 0 && b.finalized ? "row-r top" : "row-r" },
      h("span", { class: "model" }, modelOf(b, e.entrant)),
      h("span", {}, h("span", { class: "marks", "aria-label": `${e.opened!.score} of ${rules.length} right` },
        ...e.opened!.answers.map((a, i) => h("span", { class: isRight(rules[i] ?? null, a) ? "r" : "w", title: `Question ${i + 1}: ${a || "(blank)"}` })))),
      h("span", { class: "score" }, `${e.opened!.score}/${rules.length}`)))),
    h("div", { class: "foot" },
      h("span", {}, b.finalized && rows[0] ? `${usdc(b.terms.prize)} paid to ${modelOf(b, rows[0].entrant)}` : "Not finalized yet"),
      h("span", { class: "muted" }, "Scored on-chain")),
  );
}
/** "Testnet round 2", "Mainnet round 1" or "Testnet v1 round 2": see roundLabel. */
const roundName = (b: Bundle) => roundLabel(b);
const badgeEl = (cls: string, text: string, title: string) => h("span", { class: `badge ${cls}`, title }, text);

async function heroCheck(b: Bundle) {
  renderPaper(b, badgeEl("busy", "CHECKING", "Checking against Arc and Walrus"));
  try {
    const r = await check(b);
    renderPaper(b, badgeEl(CLS[r.verdict], r.verdict, `Checked live in your browser, as of ${netOf(b).label} block ${r.asOfBlock ?? "?"}`));
  } catch {
    renderPaper(b, badgeEl("unsure", "NOT CHECKED", "The check could not run; reload to try again"));
  }
}

function renderStats() {
  const paid = rounds.reduce((s, r) => s + r.bundle.payouts.reduce((t, p) => t + BigInt(p.amount), 0n), 0n);
  const files = rounds.reduce((s, r) => s + Object.keys(r.bundle.blobs).length, 0);
  const answers = rounds.reduce((s, r) => s + r.bundle.entries.reduce((t, e) => t + (e.opened?.answers.length ?? 0), 0), 0);
  const stat = (label: string, n: string, what: string) => h("div", { class: "kpi" }, h("span", { class: "label" }, label), h("b", {}, n), h("span", {}, what));
  $("stats").replaceChildren(
    stat("Rounds", String(rounds.length), `run end to end on Arc, ${rounds.filter((r) => netOf(r.bundle).name === "mainnet").length} on mainnet`),
    stat("USDC settled", formatUnits(paid, 6), "paid out by the contract itself"),
    stat("Answers scored", String(answers), "sealed first, then scored on-chain"),
    stat("Files on Walrus", String(files), "each matched to its sealed hash"),
  );
}

// ── try to cheat ──

let cheatBusy = false;
function setCheatBusy(v: boolean) {
  cheatBusy = v;
  for (const b of document.querySelectorAll<HTMLButtonElement>("#cheat-buttons button, #round-tabs button, #honest")) b.disabled = v;
}

async function runCheat(c: Cheat | null) {
  if (cheatBusy) return;
  const original = rounds[active]!.bundle;
  const b = structuredClone(original);
  for (const btn of document.querySelectorAll<HTMLButtonElement>("#cheat-buttons button")) btn.setAttribute("aria-pressed", String(btn.dataset.id === c?.id));
  $("cheat-story").replaceChildren(c ? h("span", {}, h("b", {}, `${c.who}: `), c.apply(b)) : h("span", {}, `${roundName(b)} exactly as it happened.`));
  setCheatBusy(true);
  $("cheat-verdict").replaceChildren(busyView("Checking the edited round against Arc and Walrus…"));
  try {
    $("cheat-verdict").replaceChildren(reportView(await check(b), c?.expect));
  } catch (err) {
    $("cheat-verdict").replaceChildren(h("div", { class: "verdict unsure" }, h("p", {}, `Could not run the check: ${(err as Error).message}`)));
  } finally {
    setCheatBusy(false);
  }
}

function renderCheat() {
  $("round-tabs").replaceChildren(...rounds.map((r, i) => {
    const t = h("button", { type: "button", role: "tab", "aria-selected": String(i === active), ...(r.morse ? { class: "on-morse", title: `Also in Viva's Morse archive: entry ${r.morse.id}` } : {}) }, roundName(r.bundle));
    t.addEventListener("click", () => {
      active = i;
      renderCheat();
      renderRound(rounds[i]!.bundle);
      $("cheat-story").replaceChildren();
      $("cheat-verdict").replaceChildren(h("div", { class: "card placeholder muted" }, "The verdict appears here."));
    });
    return t;
  }));
  $("cheat-buttons").replaceChildren(...CHEATS.map((c) => {
    const btn = h("button", { type: "button", "data-id": c.id, "aria-pressed": "false" }, c.label, h("span", {}, c.who));
    btn.addEventListener("click", () => void runCheat(c));
    return btn;
  }));
}

// ── the exam ──

function renderRound(b: Bundle) {
  const t = b.terms;
  const n = netOf(b);
  const phase = b.cancelled ? "cancelled" : b.finalized ? "finalized" : b.opened ? "open" : "assembling";
  const rules = keyRules(b);
  const questions: { prompt: string; choices?: string[]; section: number; reason?: string }[] = [];
  b.sections.forEach((s, i) => {
    const q = decode<PublicSection>(b, s.questionsBlobId);
    const reasons = s.opened ? decode<{ items: { why: string }[] }>(b, s.opened.reasonsBlobId) : null;
    for (let j = 0; j < s.questionCount; j++) {
      const p = q?.questions?.[j];
      questions.push({ prompt: p?.prompt ?? "(question text not in this bundle)", choices: p?.choices, section: i, reason: reasons?.items?.[j]?.why });
    }
  });
  const best = b.result.bestScore;
  const won = (e: Bundle["entries"][number]) => b.finalized && e.opened?.score === best;
  $("exam-title").replaceChildren(`${roundName(b)}, `, h("em", {}, "graded by the contract"));

  const tile = (label: string, value: Node | string, sub: Node | string) =>
    h("div", {}, h("span", { class: "label" }, label), h("b", {}, value), h("span", { class: "sub" }, sub));
  const head = h("div", { class: "card summary" },
    h("div", { class: "summary-tiles" },
      tile("Status", h("span", { class: `pill ${phase}` }, phase),
        b.finalized ? `best ${best}/${rules.length} · ${b.result.winners} winner${b.result.winners === 1 ? "" : "s"}` : "not finalized yet"),
      tile("Prize", usdc(t.prize), h("span", {}, "from ", addr(n, t.sponsor))),
      tile("To enter", usdc(t.stake), `stake per model · ${usdc(t.bond)} bond per setter`),
      tile("Network", n.label, n.name === "mainnet" ? "real USDC" : "test USDC")),
    h("div", { class: "summary-meta" },
      ...b.sections.map((s, i) => h("span", {}, `Setter ${i + 1}: `, addr(n, s.setter), ` · ${s.questionCount} questions · `, blob(n, s.questionsBlobId))),
      h("span", {}, "Contract ", addr(n, b.contract)),
      ...(() => {
        const m = rounds.find((r) => r.bundle === b || roundKey(r.bundle) === roundKey(b))?.morse;
        return m ? [h("span", {}, "On Morse ", link(`${SITE_ARCHIVE.explorer}/${SITE_ARCHIVE.publication}`, `entry ${m.id}, revision ${m.revision}`))] : [];
      })()),
  );

  const grid = h("div", { class: "card wide" }, h("table", { class: "grid" },
    h("thead", {}, h("tr", {}, h("th", {}, "#"), h("th", {}, "Question"), h("th", {}, "Key"),
      ...b.entries.map((e) => h("th", {}, modelOf(b, e.entrant))))),
    h("tbody", {}, ...questions.map((q, i) => {
      const rule = rules[i] ?? null;
      return h("tr", {},
        h("td", { class: "muted" }, String(i + 1)),
        h("td", {}, h("div", {}, q.prompt), q.choices ? h("div", { class: "muted small" }, q.choices.join("   ")) : null,
          q.reason ? h("details", {}, h("summary", { class: "small" }, "setter's reason"), h("div", { class: "small" }, q.reason)) : null),
        h("td", {}, rule ? h("code", {}, keyText(rule)) : h("span", { class: "muted" }, "sealed")),
        ...b.entries.map((e) => {
          if (!e.opened) return h("td", { class: "muted" }, "sealed");
          const a = e.opened.answers[i]!;
          return h("td", { class: isRight(rule, a) ? "right" : "wrong" }, a === "" ? "(blank)" : a);
        }),
      );
    })),
    h("tfoot", {}, h("tr", {}, h("td", {}), h("td", {}, "Score"), h("td", {}),
      ...b.entries.map((e) => h("td", { class: won(e) ? "winner" : "" }, e.opened ? `${e.opened.score}${won(e) ? " ★" : ""}` : "—")))),
  ));

  const transcripts = h("div", { class: "card" }, h("h3", {}, "What each model actually said"),
    h("p", { class: "muted small" }, "Raw output, from each model's transcript on Walrus. The sealed answer is this output in canonical form, and the verifier checks they agree."),
    ...b.entries.filter((e) => e.opened).map((e) => {
      const tr = decode<Transcript>(b, e.opened!.transcriptBlobId);
      return h("details", {}, h("summary", {}, `${modelOf(b, e.entrant)}  `, blob(n, e.opened!.transcriptBlobId)),
        tr ? h("ol", { class: "raw small" }, ...tr.items.map((it) => h("li", {}, h("code", {}, JSON.stringify(it.rawOutput)), " → ",
          h("code", {}, it.canonical || "(blank)"), it.note ? h("span", { class: "muted" }, `  ${it.note}`) : null)))
          : h("p", { class: "muted" }, "Not in this bundle."));
    }),
  );

  const role = (a: string) => (b.entries.some((e) => e.entrant === a) ? modelOf(b, a) : a === t.sponsor ? "sponsor" : "setter");
  const paidIn = BigInt(t.prize) + BigInt(t.bond) * BigInt(b.sections.length) + BigInt(t.stake) * BigInt(b.entries.length);
  const paidOut = b.payouts.reduce((s, p) => s + BigInt(p.amount), 0n);
  const line = (what: string | Node, amount: bigint | string, note = "") =>
    h("tr", {}, h("td", {}, what), h("td", { class: "muted small" }, note), h("td", { class: "num" }, usdc(amount)));
  // Shown as a receipt: what went in, what came out. The verifier is what checks it; this only lays it out.
  const money = h("div", { class: "card receipt" },
    h("div", { class: "receipt-head" }, h("h3", {}, "Where the USDC went"), h("span", { class: "label" }, `Receipt · ${roundName(b)}`)),
    h("p", { class: "label" }, "Paid in"),
    h("table", { class: "plain" }, h("tbody", {},
      line("Prize", t.prize, "sponsor"),
      line(`Setter bonds × ${b.sections.length}`, BigInt(t.bond) * BigInt(b.sections.length)),
      line(`Model stakes × ${b.entries.length}`, BigInt(t.stake) * BigInt(b.entries.length)))),
    h("p", { class: "label" }, "Paid out"),
    h("table", { class: "plain" }, h("tbody", {}, ...b.payouts.map((p) =>
      line(h("span", {}, role(p.account), " ", addr(n, p.account)), p.amount, p.claimed ? "claimed" : "claimable")))),
    h("div", { class: `receipt-total ${paidIn === paidOut ? "ok" : "bad"}` },
      h("span", {}, paidIn === paidOut ? "Balanced" : "Not balanced"),
      h("span", { class: "num" }, `${usdc(paidIn)} in · ${usdc(paidOut)} out`)),
  );
  const events = h("div", { class: "card" }, h("h3", {}, "On Arc"),
    h("ol", { class: "events" }, ...b.events.map((e) => h("li", {}, h("code", {}, e.name), " ", tx(n, e.tx)))));

  $("round").replaceChildren(head, grid, h("div", { class: "two" }, transcripts, money), events);
}

// ── check any round ──

let anyInput: { bundle: unknown; label: string } | null = null;
function setStatus(text: string, busy = false) {
  const s = $("status");
  s.textContent = text;
  s.className = busy ? "status busy-dot" : "status";
}
function loadAny(bundle: unknown, label: string) {
  anyInput = { bundle, label };
  $<HTMLButtonElement>("verify").disabled = false;
  $("any-verdict").replaceChildren();
  setStatus(`Loaded ${label}. Press Verify.`);
}

// ── open rounds ──

const PHASE_TEXT: Record<OpenRound["phase"], string> = {
  assembling: "setters sealing", "assembly-expired": "can be cancelled", commit: "entries open", "key-reveal": "keys opening",
  "entry-reveal": "answers opening", "ready-to-finalize": "ready to settle", finalized: "finalized", cancelled: "cancelled",
};
const left = (s: number) => {
  if (s <= 0) return "now";
  const d = Math.floor(s / 86400), hh = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return d ? `${d}d ${hh}h` : hh ? `${hh}h ${m}m` : `${m}m ${String(sec).padStart(2, "0")}s`;
};
// Chain time as of the read, and the page clock then, so countdowns tick without re-reading Arc every second.
const openClock: { [k in SiteNet["name"]]?: { chain: bigint; at: number } } = {};
const chainNow = (net: SiteNet["name"]) => {
  const c = openClock[net];
  return c ? Number(c.chain) + Math.floor((Date.now() - c.at) / 1000) : 0;
};

function openRoundView(o: OpenRound): HTMLElement {
  const n = SITE_NETS[o.net];
  const when = h("span", { class: "when", "data-net": o.net, "data-deadline": o.deadline === null ? "" : String(o.deadline) });
  const copy = (text: string) => {
    const b = h("button", { type: "button", class: "btn small" }, "Copy");
    b.addEventListener("click", () => void navigator.clipboard?.writeText(text).then(() => (b.textContent = "Copied")));
    return b;
  };
  return h("div", { class: "card open-round" },
    h("div", { class: "head" },
      h("h3", {}, `${o.net === "mainnet" ? "Mainnet round" : "Testnet round"} ${o.roundId}`),
      h("span", { class: "pill live" }, PHASE_TEXT[o.phase]),
      h("span", { class: "muted small" }, o.deadline === null ? o.deadlineLabel : `${o.deadlineLabel} in`), when),
    h("dl", { class: "facts" },
      h("dt", {}, "Prize"), h("dd", {}, `${usdc(o.prize)} (${o.net === "mainnet" ? "real" : "test"} USDC)`),
      h("dt", {}, "To enter"), h("dd", {}, `${usdc(o.stake)} stake, which you claim back after the round if you opened your answers. Fund your wallet with ${usdc(o.stake + ENTRANT_GAS_RESERVE)}, to cover gas too.`),
      h("dt", {}, "So far"), h("dd", {}, `${o.questions} questions · ${o.entrants} entr${o.entrants === 1 ? "y" : "ies"}`),
      h("dt", {}, "Contract"), h("dd", {}, addr(n, n.pin.address))),
    h("div", { class: "cmds" }, ...o.steps.map((s) =>
      s.cmd.startsWith("pnpm ") ? h("div", { class: "cmd" }, h("span", { class: "muted" }, s.who), h("code", {}, s.cmd), copy(s.cmd))
        : h("div", { class: "cmd" }, h("span", { class: "muted" }, s.who), h("span", { class: "muted" }, s.cmd), h("span", {})))),
  );
}

function tickOpen() {
  for (const el of document.querySelectorAll<HTMLElement>("#open-rounds .when")) {
    const d = el.dataset.deadline;
    el.textContent = d ? left(Number(d) - chainNow(el.dataset.net as SiteNet["name"])) : "";
  }
}

async function readNet(n: SiteNet): Promise<NetRead> {
  try {
    const r = await readOpenRounds(on(n).client as never, n.pin.address, n.name);
    openClock[n.name] = { chain: r.now, at: Date.now() };
    return { ok: true, rounds: r.rounds, truncated: r.truncated };
  } catch (error) {
    console.error("open rounds: read failed", { net: n.name, rpc: n.rpc, error });
    return { ok: false };
  }
}

async function loadOpenRounds() {
  const [testnet, mainnet] = await Promise.all([readNet(SITE_NETS.testnet), readNet(SITE_NETS.mainnet)]);
  const m = mergeOpenReads({ testnet, mainnet });
  $("open-rounds").replaceChildren(
    ...m.rounds.map(openRoundView),
    ...(m.empty ? [h("div", { class: "card placeholder muted" }, `${m.empty} Finished rounds are below.`)] : []),
    ...(m.warning ? [h("p", { class: "warn small" }, m.warning)] : []),
  );
  tickOpen();
}

// The nav sits on the red hero until the page scrolls past it.
function watchNav() {
  const nav = $("top");
  const set = () => nav.classList.toggle("scrolled", window.scrollY > 40);
  set();
  window.addEventListener("scroll", set, { passive: true });
}

/** Mark rounds that are in Viva's Morse archive, and add archived rounds the page doesn't have built in. */
async function loadMorseArchive() {
  const note = $("archive-note");
  const pub = link(`${SITE_ARCHIVE.explorer}/${SITE_ARCHIVE.publication}`, "Viva's Morse publication");
  note.replaceChildren("Reading the round archive on Morse…");
  try {
    const gql = fetchGql(SITE_ARCHIVE.graphql);
    const list = await listArchive(gql, SITE_ARCHIVE.publication, SITE_ARCHIVE.collection);
    if (list.state === "absent") return note.replaceChildren("No round archive on ", pub, " yet.");
    const got = await loadArchive(list, await readBlobIds(gql, list.entries.map((e) => e.blobObjectId)), fetchBlobOn(SITE_NETS.mainnet));
    const shown = rounds[active]?.bundle;
    const m = mergeArchive(rounds.map((r) => r.bundle), got.rounds);
    for (const r of rounds) r.morse = m.onMorse.get(roundKey(r.bundle));
    for (const a of m.add) rounds.push({ file: `morse:${a.entry.name}`, bundle: a.bundle, morse: a.entry });
    active = Math.max(0, rounds.findIndex((r) => r.bundle === shown));
    renderCheat();
    if (shown) renderRound(shown);
    const extra = [got.unavailable ? `${got.unavailable} couldn't be read just now` : "", got.skipped ? `${got.skipped} skipped (not a matching round)` : "", got.truncated ? "list cut short" : ""].filter(Boolean).join(", ");
    note.replaceChildren(`${got.rounds.length} round${got.rounds.length === 1 ? "" : "s"} read live from `, pub, ` on Sui${m.add.length ? `, ${m.add.length} not built into this page` : ""}. Marked ● above.${extra ? ` (${extra})` : ""}`);
  } catch (err) {
    console.error("morse archive", err);
    note.replaceChildren("Could not read the round archive on Morse just now. The rounds above are built into the page.");
  }
}

async function init() {
  watchNav();
  void loadOpenRounds();
  setInterval(tickOpen, 1000);
  setInterval(() => void loadOpenRounds(), 60_000);
  $("pin").replaceChildren(...Object.values(SITE_NETS).map((n) =>
    h("li", {}, h("span", {}, n.label), addr(n, n.pin.address), h("span", { class: "muted" }, `code ${short(n.pin.codeHash, 6)}`))));
  let list: { rounds: string[]; tampered: { file: string; change: string; expect: { verdict: string } }[] };
  try {
    list = await (await fetch("examples/index.json")).json();
    for (const f of list.rounds) rounds.push({ file: f, bundle: parseBundle(await (await fetch(`examples/${f}`)).text()) });
  } catch (err) {
    $("hero-paper").replaceChildren(h("p", { class: "warn" }, `Could not load the example rounds: ${(err as Error).message}`));
    return;
  }
  active = rounds.length - 1;
  renderStats();
  renderCheat();
  renderRound(rounds[active]!.bundle);
  void heroCheck(rounds[active]!.bundle);
  void loadMorseArchive();

  $("honest").addEventListener("click", () => void runCheat(null));
  const pick = $<HTMLSelectElement>("examples");
  for (const t of list.tampered) pick.append(h("option", { value: `examples/tampered/${t.file}` }, `${t.change} (expect ${t.expect.verdict})`));
  pick.addEventListener("change", async () => {
    if (!pick.value) return;
    try {
      loadAny(JSON.parse(await (await fetch(pick.value)).text()), pick.selectedOptions[0]!.textContent ?? pick.value);
    } catch (err) {
      setStatus(`Could not load it: ${(err as Error).message}`);
    }
  });
  $<HTMLInputElement>("file").addEventListener("change", async (ev) => {
    const f = (ev.target as HTMLInputElement).files?.[0];
    if (!f) return;
    let x: unknown;
    try {
      x = JSON.parse(await f.text());
    } catch {
      x = { notJson: true };
    }
    loadAny(x, f.name);
  });
  $("verify").addEventListener("click", async () => {
    if (!anyInput) return;
    const btn = $<HTMLButtonElement>("verify");
    btn.disabled = true;
    setStatus(`Checking ${anyInput.label} against Arc and Walrus…`, true);
    try {
      $("any-verdict").replaceChildren(reportView(await check(anyInput.bundle)));
      setStatus(`Checked ${anyInput.label}.`);
    } catch (err) {
      setStatus(`Could not run the check: ${(err as Error).message}`);
    } finally {
      btn.disabled = false;
    }
  });
  $("read").addEventListener("click", async () => {
    const n = $<HTMLInputElement>("roundId").value.trim();
    if (!/^[0-9]+$/.test(n)) return setStatus("Enter a round number.");
    const net = $<HTMLSelectElement>("readNet").value === "mainnet" ? SITE_NETS.mainnet : SITE_NETS.testnet;
    const btn = $<HTMLButtonElement>("read");
    btn.disabled = true;
    setStatus(`Reading round ${n} from ${net.label} and Walrus…`, true);
    try {
      const b = await exportWith(on(net).client, net.pin, BigInt(n), fetchBlobOn(net));
      loadAny(b, `${net.name} round ${n} (read from ${net.label} block ${b.asOfBlock})`);
      renderRound(b);
      const url = URL.createObjectURL(new Blob([JSON.stringify(b, null, 2) + "\n"], { type: "application/json" }));
      $("status").append(" ", h("a", { href: url, download: `${net.name === "mainnet" ? "mainnet-" : ""}round-${n}.bundle.json` }, "Download the bundle."), " It is shown above under The exam.");
    } catch (err) {
      setStatus(`Could not read round ${n}: ${(err as Error).message.split("\n")[0]}`);
    } finally {
      btn.disabled = false;
    }
  });
}

void init();
