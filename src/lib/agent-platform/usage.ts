// FDY-376 · AOA-00 — turn a Messages API `usage` block into the five counts the
// cost ledger prices (FDY-376 §1). Pure: no I/O. The DB prices them (P9-B).
//
// The API reports cache writes two ways: the per-TTL breakdown
// `cache_creation.{ephemeral_5m_input_tokens, ephemeral_1h_input_tokens}`, and the
// flat `cache_creation_input_tokens`. Prefer the breakdown; when only the flat
// figure is present, attribute it to the step's routed cache duration so a 1h
// write is never priced as a 5m one (or the reverse) by accident.

export type CacheDuration = "none" | "5m" | "1h";

export type UsageLike = {
  input_tokens?: number | null;
  output_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
  cache_creation?: {
    ephemeral_5m_input_tokens?: number | null;
    ephemeral_1h_input_tokens?: number | null;
  } | null;
};

export type UsageCounts = {
  input: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
  cacheRead: number;
  output: number;
};

const n = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0);

export function usageCounts(usage: UsageLike | null | undefined, cacheDuration: CacheDuration = "5m"): UsageCounts {
  const u = usage ?? {};
  const b = u.cache_creation;
  const has5 = b != null && typeof b.ephemeral_5m_input_tokens === "number";
  const has1 = b != null && typeof b.ephemeral_1h_input_tokens === "number";
  let w5 = has5 ? n(b!.ephemeral_5m_input_tokens) : 0;
  let w1 = has1 ? n(b!.ephemeral_1h_input_tokens) : 0;
  if (!has5 && !has1) {
    const flat = n(u.cache_creation_input_tokens);
    if (cacheDuration === "1h") w1 = flat;
    else w5 = flat;
  }
  return { input: n(u.input_tokens), cacheWrite5m: w5, cacheWrite1h: w1, cacheRead: n(u.cache_read_input_tokens), output: n(u.output_tokens) };
}

/** Prompt length used to pick a price tier (Haiku ≤100K vs >100K). Mirrors agent_calls.prompt_tokens. */
export function promptTokens(c: UsageCounts): number {
  return c.input + c.cacheWrite5m + c.cacheWrite1h + c.cacheRead;
}
