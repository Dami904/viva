// Structured logging. One JSON object per line on stderr, so stdout stays clean for command output.

type Level = "info" | "warn" | "error";

export function log(level: Level, msg: string, meta: Record<string, unknown> = {}): void {
  if (process.env.SEALED_QUIET && level !== "error") return;
  const line = JSON.stringify({ ts: new Date().toISOString(), level, msg, ...meta }, (_k, v) =>
    typeof v === "bigint" ? v.toString() : v,
  );
  process.stderr.write(line + "\n");
}

/** Fields worth keeping from any thrown value, including viem's revert details and the underlying cause. */
export function errorInfo(err: unknown): Record<string, unknown> {
  if (!(err instanceof Error)) return { errorMessage: String(err) };
  const e = err as Error & { shortMessage?: string; details?: string; metaMessages?: string[] };
  const out: Record<string, unknown> = { errorName: e.name, errorMessage: e.shortMessage ?? e.message };
  if (e.details) out.errorDetails = e.details;
  if (e.metaMessages?.length) out.errorMeta = e.metaMessages.join(" | ");
  if (e.cause instanceof Error) {
    const c = e.cause as Error & { shortMessage?: string };
    out.errorCause = `${c.name}: ${c.shortMessage ?? c.message}`;
  } else if (e.cause !== undefined) {
    out.errorCause = String(e.cause);
  }
  return out;
}
