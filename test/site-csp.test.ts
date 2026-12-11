// The hosted page's Content-Security-Policy must let it reach every network it reads. Without this, the browser
// blocks the request and the page can only say CAN'T CERTIFY or "could not read" for that network.

import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { SITE_ARCHIVE } from "../web/archive-site.js";
import { SITE_NETS } from "../web/networks.js";

test("vercel.json's connect-src allows every site network's RPC and Walrus aggregator", () => {
  const config = JSON.parse(fs.readFileSync("vercel.json", "utf8")) as { headers: { headers: { key: string; value: string }[] }[] };
  const csp = config.headers.flatMap((h) => h.headers).find((h) => h.key === "Content-Security-Policy")!.value;
  const connect = csp.split(";").map((d) => d.trim().split(/\s+/)).find((d) => d[0] === "connect-src")!.slice(1);
  for (const n of Object.values(SITE_NETS)) {
    for (const url of [n.rpc, n.aggregator]) assert.ok(connect.includes(new URL(url).origin), `${n.name}: ${url} is blocked by connect-src`);
  }
  for (const url of [SITE_ARCHIVE.graphql, SITE_ARCHIVE.aggregator]) assert.ok(connect.includes(new URL(url).origin), `archive: ${url} is blocked by connect-src`);
});
