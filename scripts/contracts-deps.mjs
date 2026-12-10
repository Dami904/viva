// Fetch the contract test library at a pinned commit. It is not committed to this repo.
import { execFileSync } from "node:child_process";
import fs from "node:fs";

const TAG = "v1.17.0";
const COMMIT = "f3dae6e6ee381f25eb6a246f7da9b85c91a68219";
const dir = "contracts/lib/forge-std";

if (!fs.existsSync(`${dir}/src/Test.sol`)) {
  fs.mkdirSync("contracts/lib", { recursive: true });
  execFileSync("git", ["clone", "--depth", "1", "--branch", TAG, "https://github.com/foundry-rs/forge-std", dir], { stdio: "inherit" });
  const head = execFileSync("git", ["-C", dir, "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  fs.rmSync(`${dir}/.git`, { recursive: true, force: true });
  if (head !== COMMIT) {
    fs.rmSync(dir, { recursive: true, force: true });
    console.error(`forge-std ${TAG} is at ${head}, expected ${COMMIT}. The tag moved; not using it.`);
    process.exit(1);
  }
  console.log(`forge-std ${TAG} (${COMMIT.slice(0, 10)}) installed`);
}
