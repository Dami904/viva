// Post-quantum envelopes: one plaintext, readable only by a named list of recipients.
//
// ML-KEM-768 (NIST FIPS 203) gives each recipient a fresh shared secret; a key-encryption key derived from it with
// keccak256 wraps one random content key; AES-256-GCM encrypts the body under that content key. Everything that
// must stay secret rests on ML-KEM's lattice problem and on symmetric primitives, none on elliptic curves or
// pairings. Browser-safe: no Node APIs.
//
// Integrity of *what* was sealed comes from a hash on Arc, not from this envelope: any recipient knows the content
// key and could encrypt a different body. Callers check the opened plaintext against the sealed hash.

import { ml_kem768 } from "@noble/post-quantum/ml-kem.js";
import { gcm } from "@noble/ciphers/aes.js";
import { keccak256, concat, toBytes } from "viem";

export const ENVELOPE_VERSION = "viva-pq-1";
const KEM = "ML-KEM-768";
const AEAD = "AES-256-GCM";
const SEED_BYTES = 64;
const PUBLIC_KEY_BYTES = 1184;
const KEM_CT_BYTES = 1088;
const NONCE_BYTES = 12;
const MAX_RECIPIENTS = 256;

export type EnvelopeCode = "envelope_invalid" | "bad_recipients" | "bad_context" | "not_a_recipient" | "cannot_open";

export class EnvelopeError extends Error {
  constructor(
    readonly code: EnvelopeCode,
    message: string,
  ) {
    super(`${code}: ${message}`);
    this.name = "EnvelopeError";
  }
}

export interface Recipient {
  /** Who this entry is for, e.g. an Arc address in lower case. Bound into the wrap, so an entry can't be moved. */
  id: string;
  /** ML-KEM-768 ciphertext, base64. */
  kem: string;
  /** Wrap nonce + AES-256-GCM(content key), base64. */
  wrap: string;
}

export interface Envelope {
  v: typeof ENVELOPE_VERSION;
  kem: typeof KEM;
  aead: typeof AEAD;
  /** What this is, e.g. "viva-pq-1/arc-5042002/0x…/round-3/questions/0". Authenticated, so it can't be swapped. */
  context: string;
  recipients: Recipient[];
  nonce: string;
  body: string;
}

export interface PqKeyPair {
  publicKey: Uint8Array;
  secretKey: Uint8Array;
}

/** A deterministic ML-KEM-768 key pair from a 64-byte secret seed (keep the seed, not the key). */
export function pqKeyPair(seed: Uint8Array): PqKeyPair {
  if (!(seed instanceof Uint8Array) || seed.length !== SEED_BYTES) throw new Error(`pqKeyPair needs a ${SEED_BYTES}-byte seed`);
  const { publicKey, secretKey } = ml_kem768.keygen(seed);
  return { publicKey, secretKey };
}

/** keccak256 of a public key: what Arc stores to name a recipient's key. */
export function publicKeyHash(publicKey: Uint8Array): `0x${string}` {
  return keccak256(publicKey);
}

/** Base64 without Node's Buffer, in chunks so a large payload can't overflow the call stack. */
export function toBase64(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}
const b64 = toBase64;

/** True if `publicKey` is a usable ML-KEM-768 public key (right length, every coefficient in range). */
export function isValidPublicKey(publicKey: Uint8Array): boolean {
  if (!(publicKey instanceof Uint8Array) || publicKey.length !== PUBLIC_KEY_BYTES) return false;
  try {
    ml_kem768.encapsulate(publicKey);
    return true;
  } catch {
    return false;
  }
}
function unb64(s: string, what: string): Uint8Array {
  if (typeof s !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(s) || s.length % 4 !== 0) {
    throw new EnvelopeError("envelope_invalid", `${what} is not base64`);
  }
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function randomBytes(n: number): Uint8Array {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return b;
}

/** The key that wraps the content key for one recipient: bound to the shared secret, its ciphertext, the id and
 *  the context, so a wrap can't be replayed under another id or in another envelope's context. */
function kek(sharedSecret: Uint8Array, kemCt: Uint8Array, id: string, context: string): Uint8Array {
  return toBytes(
    keccak256(concat([toBytes(`${ENVELOPE_VERSION}/kek`), sharedSecret, keccak256(kemCt), toBytes(keccak256(toBytes(id))), toBytes(keccak256(toBytes(context)))])),
  );
}

export function sealFor(plaintext: Uint8Array, recipients: { id: string; publicKey: Uint8Array }[], context: string): Envelope {
  if (typeof context !== "string" || context.length === 0) throw new EnvelopeError("bad_context", "context is empty");
  if (!Array.isArray(recipients) || recipients.length === 0 || recipients.length > MAX_RECIPIENTS) {
    throw new EnvelopeError("bad_recipients", `needs 1 to ${MAX_RECIPIENTS} recipients`);
  }
  const ids = new Set<string>();
  for (const r of recipients) {
    if (typeof r.id !== "string" || r.id.length === 0 || ids.has(r.id)) throw new EnvelopeError("bad_recipients", `missing or duplicate id ${r.id}`);
    if (!(r.publicKey instanceof Uint8Array) || r.publicKey.length !== PUBLIC_KEY_BYTES) {
      throw new EnvelopeError("bad_recipients", `${r.id}: not an ML-KEM-768 public key`);
    }
    ids.add(r.id);
  }

  const contentKey = randomBytes(32);
  const nonce = randomBytes(NONCE_BYTES);
  const aad = toBytes(context);
  const body = gcm(contentKey, nonce, aad).encrypt(plaintext);
  const out: Recipient[] = recipients.map((r) => {
    let kem;
    try {
      kem = ml_kem768.encapsulate(r.publicKey);
    } catch (e) {
      throw new EnvelopeError("bad_recipients", `${r.id}: ${(e as Error).message}`);
    }
    const wrapNonce = randomBytes(NONCE_BYTES);
    const wrapped = gcm(kek(kem.sharedSecret, kem.cipherText, r.id, context), wrapNonce, aad).encrypt(contentKey);
    return { id: r.id, kem: b64(kem.cipherText), wrap: b64(concat([wrapNonce, wrapped])) };
  });
  contentKey.fill(0);
  return { v: ENVELOPE_VERSION, kem: KEM, aead: AEAD, context, recipients: out, nonce: b64(nonce), body: b64(body) };
}

/** Open an envelope as `id`. Throws `not_a_recipient` if `id` isn't listed, `cannot_open` for a wrong key, a wrong
 *  context or any edited byte. Never returns unauthenticated plaintext. */
export function openAs(env: Envelope, id: string, secretKey: Uint8Array, context: string): Uint8Array {
  const r = env.recipients.find((x) => x.id === id);
  if (!r) throw new EnvelopeError("not_a_recipient", `${id} is not on this envelope's recipient list`);
  try {
    if (env.context !== context) throw new Error("context differs");
    const kemCt = unb64(r.kem, "kem");
    const wrap = unb64(r.wrap, "wrap");
    const ss = ml_kem768.decapsulate(kemCt, secretKey); // a wrong key yields a pseudo-random secret, caught by GCM
    const aad = toBytes(context);
    const contentKey = gcm(kek(ss, kemCt, id, context), wrap.slice(0, NONCE_BYTES), aad).decrypt(wrap.slice(NONCE_BYTES));
    const plain = gcm(contentKey, unb64(env.nonce, "nonce"), aad).decrypt(unb64(env.body, "body"));
    contentKey.fill(0);
    return plain;
  } catch (e) {
    if (e instanceof EnvelopeError && e.code !== "envelope_invalid") throw e;
    throw new EnvelopeError("cannot_open", `as ${id}: ${(e as Error).message}`);
  }
}

/** Parse untrusted JSON into an Envelope, checking every field's form. Never throws anything but EnvelopeError. */
export function parseEnvelope(text: string): Envelope {
  const bad = (why: string): never => {
    throw new EnvelopeError("envelope_invalid", why);
  };
  let x: unknown;
  try {
    x = JSON.parse(text);
  } catch {
    return bad("not JSON");
  }
  if (typeof x !== "object" || x === null || Array.isArray(x)) return bad("not an object");
  const o = x as Record<string, unknown>;
  const keys = ["v", "kem", "aead", "context", "recipients", "nonce", "body"];
  if (Object.keys(o).length !== keys.length || !keys.every((k) => k in o)) return bad("unexpected or missing fields");
  if (o.v !== ENVELOPE_VERSION || o.kem !== KEM || o.aead !== AEAD) return bad("unsupported version or algorithms");
  if (typeof o.context !== "string" || o.context.length === 0) return bad("context");
  if (unb64(o.nonce as string, "nonce").length !== NONCE_BYTES) return bad("nonce length");
  if (unb64(o.body as string, "body").length < 16) return bad("body too short");
  if (!Array.isArray(o.recipients) || o.recipients.length === 0 || o.recipients.length > MAX_RECIPIENTS) return bad("recipients");
  const ids = new Set<string>();
  for (const r of o.recipients as unknown[]) {
    if (typeof r !== "object" || r === null) return bad("recipient");
    const e = r as Record<string, unknown>;
    if (Object.keys(e).length !== 3 || typeof e.id !== "string" || e.id.length === 0 || ids.has(e.id)) return bad("recipient id");
    ids.add(e.id);
    if (unb64(e.kem as string, "kem").length !== KEM_CT_BYTES) return bad("kem length");
    if (unb64(e.wrap as string, "wrap").length !== NONCE_BYTES + 32 + 16) return bad("wrap length");
  }
  return o as unknown as Envelope;
}
