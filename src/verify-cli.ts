// The `viva verify` command's logic, apart from the live wiring, so its exit codes are tested.
// 0 VERIFIED, 1 REFUSED, 2 CAN'T CERTIFY, 3 the check could not run. A missing file or a crash is never REFUSED.

import fs from "node:fs";
import { errorInfo, log } from "./log.js";
import type { Report } from "./verify.js";

export const EXIT = { VERIFIED: 0, REFUSED: 1, "CAN'T CERTIFY": 2, COULD_NOT_RUN: 3 } as const;

export async function runVerify(file: string, check: (input: unknown) => Promise<Report>, print: (line: string) => void = console.log): Promise<number> {
  let text: string;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch (err) {
    print(`could not read ${file}: ${errorInfo(err).errorMessage}`);
    return EXIT.COULD_NOT_RUN;
  }
  let input: unknown;
  try {
    input = JSON.parse(text);
  } catch {
    input = { notJson: true }; // a file that isn't JSON is a malformed bundle: REFUSED bundle_invalid
  }
  let r: Report;
  try {
    r = await check(input);
  } catch (err) {
    log("error", "verify could not run", errorInfo(err));
    print(`could not run the check: ${errorInfo(err).errorMessage}`);
    return EXIT.COULD_NOT_RUN;
  }
  print(`${r.verdict}${r.asOfBlock !== null ? ` (as of Arc block ${r.asOfBlock})` : ""}`);
  for (const f of r.findings) print(`  ${f.code}: ${f.detail}`);
  for (const c of r.checked) print(`  ok    ${c}`);
  for (const w of r.warnings) print(`  note  ${w}`);
  return EXIT[r.verdict];
}
