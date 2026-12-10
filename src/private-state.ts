// Files a party must keep until it opens: salts, keys, answers. Written once, durably, and never overwritten.
// Pure file handling with the directory passed in, so it is tested offline.

import fs from "node:fs";
import path from "node:path";

export class StateExistsError extends Error {
  constructor(public readonly file: string) {
    super(`${file} already exists. It holds a salt that can't be recreated; refusing to overwrite it.`);
    this.name = "StateExistsError";
  }
}

export function durableWrite(file: string, text: string, flag: "wx" | "w"): void {
  const fd = fs.openSync(file, flag, 0o600);
  try {
    fs.writeSync(fd, text);
    fs.fsyncSync(fd); // on disk before any transaction that depends on it is sent
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * Write a new state file. Fails with StateExistsError if one is already there. The content is written to a
 * temporary file and linked into place, so the file appears whole or not at all, and the link itself refuses
 * to replace an existing file (no gap between checking and writing).
 */
export function writeOnce(dir: string, name: string, value: unknown): void {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  durableWrite(tmp, JSON.stringify(value, null, 2) + "\n", "wx");
  try {
    fs.linkSync(tmp, file);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") throw new StateExistsError(file);
    throw err;
  } finally {
    fs.rmSync(tmp, { force: true });
  }
  syncDir(dir); // the new name must survive a power cut too, not only the bytes
}

/** fsync a directory so a new entry in it is durable. Windows can't open a directory this way; NTFS journals
 *  the metadata, so it is skipped there. */
function syncDir(dir: string): void {
  if (process.platform === "win32") return;
  const fd = fs.openSync(dir, "r");
  try {
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
}

export function readState<T>(dir: string, name: string): T | null {
  const file = path.join(dir, name);
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, "utf8")) as T;
  } catch (err) {
    throw new Error(`${file} is unreadable. It may hold the only copy of a salt: repair it by hand, don't delete it.`, { cause: err });
  }
}

/**
 * Record progress (for example "sent") on an existing state file. Only the listed fields change; everything
 * already in the file, the salt above all, is kept as it was.
 */
export function markState(dir: string, name: string, patch: Record<string, unknown>): void {
  const file = path.join(dir, name);
  const current = readState<Record<string, unknown>>(dir, name);
  if (!current) throw new Error(`${file} does not exist`);
  for (const k of Object.keys(patch)) {
    if (k in current && !["status", "commitTx", "openTx", "updatedAt"].includes(k)) throw new Error(`refusing to change "${k}" in ${file}`);
  }
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  durableWrite(tmp, JSON.stringify({ ...current, ...patch, updatedAt: new Date().toISOString() }, null, 2) + "\n", "wx");
  fs.renameSync(tmp, file);
}
