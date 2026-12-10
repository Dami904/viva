// What a Walrus aggregator response means. Pure, so the three-way split is tested offline.
// Measured behaviour is in docs/API_NOTES.md.

export type BlobStatus =
  | "ok" // 200: the bytes are in the body
  | "missing" // the aggregator positively says this blob isn't on Walrus
  | "invalid" // the blob ID itself doesn't parse
  | "unavailable"; // anything else: an outage, a timeout, an unexpected status. Never read as "missing".

export function classifyBlobResponse(status: number, body: string): BlobStatus {
  if (status === 200) return "ok";
  if (status === 404 && body.includes("BLOB_NOT_FOUND")) return "missing";
  if (status === 400 && body.includes("blob ID")) return "invalid";
  return "unavailable";
}

export type BlobResult =
  | { kind: "ok"; bytes: Uint8Array }
  | { kind: "missing" }
  | { kind: "invalid" }
  | { kind: "unavailable"; why: string };
