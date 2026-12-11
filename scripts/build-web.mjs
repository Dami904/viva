// Build the web page into web/dist: bundle web/main.ts, copy the page and the example bundles beside it.
// Offline. `node scripts/build-web.mjs --serve` also serves it at http://localhost:8017.
import fs from "node:fs";
import { siteRounds } from "./round-order.mjs";
import * as esbuild from "esbuild";

const out = "web/dist";
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(`${out}/examples/tampered`, { recursive: true });
for (const f of ["index.html", "style.css"]) fs.copyFileSync(`web/${f}`, `${out}/${f}`);
fs.cpSync("web/assets", `${out}/assets`, { recursive: true });
// Fonts are served from the page's own origin (the CSP allows no other): Inter and Instrument Serif, both OFL-1.1.
fs.mkdirSync(`${out}/assets/fonts`, { recursive: true });
for (const f of [
  "node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2",
  "node_modules/@fontsource/instrument-serif/files/instrument-serif-latin-400-normal.woff2",
  "node_modules/@fontsource/instrument-serif/files/instrument-serif-latin-400-italic.woff2",
]) fs.copyFileSync(f, `${out}/assets/fonts/${f.split("/").pop()}`);

const rounds = siteRounds(fs.readdirSync("examples"));
for (const r of rounds) fs.copyFileSync(`examples/${r}`, `${out}/examples/${r}`);
const manifest = JSON.parse(fs.readFileSync("examples/tampered/manifest.json", "utf8"));
const tampered = manifest.filter((t) => !t.file.startsWith("../"));
for (const t of tampered) fs.copyFileSync(`examples/tampered/${t.file}`, `${out}/examples/tampered/${t.file}`);
fs.writeFileSync(`${out}/examples/index.json`, JSON.stringify({ rounds, tampered }, null, 2) + "\n");

const options = { entryPoints: ["web/main.ts"], bundle: true, format: "esm", target: "es2022", outfile: `${out}/app.js`, minify: true, sourcemap: true, logLevel: "warning" };
if (process.argv.includes("--serve")) {
  const want = Number(process.env.PORT ?? 8017);
  const ctx = await esbuild.context(options);
  try {
    const { port } = await ctx.serve({ servedir: out, port: want });
    console.log(`serving web/dist at http://localhost:${port}`);
  } catch (err) {
    await ctx.dispose();
    if (!/bind|in use|EADDRINUSE/i.test(String(err))) throw err;
    console.error(`Port ${want} is already in use. If pnpm web is already running, open http://localhost:${want}`);
    console.error("Otherwise use another port, for example: PORT=8018 pnpm web");
    process.exit(1);
  }
} else {
  await esbuild.build(options);
  const kb = (fs.statSync(`${out}/app.js`).size / 1024).toFixed(0);
  console.log(`web/dist: app.js ${kb} KB, ${rounds.length} round(s), ${tampered.length} tampered examples`);
}
