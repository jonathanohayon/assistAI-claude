// Removes anything key-shaped from a text before WE store it (logs, events).
// Same patterns as the voice worker's scrubSecrets (assistAI-claude-agent
// src/provider-refusal.ts), plus the masked key form a provider echoes in a
// 401 body ("sk-proj-****…abcd": the asterisks break the {6,} class).
// Import-free: reusable anywhere, client included.

const REDACTED = "[redacted]";

/** The text with every credential-looking run replaced by [redacted]. */
export function scrubSecrets(text: string): string {
  return (
    text
      .replace(/authorization\s*[:=]\s*\S+(\s+\S+)?/gi, `authorization=${REDACTED}`)
      .replace(/bearer\s+\S+/gi, `bearer ${REDACTED}`)
      .replace(/\b(api[_-]?key|key|token|secret|password)\b(\s*["']?\s*[:=]\s*["']?)[^\s"',}]+/gi, `$1$2${REDACTED}`)
      // Masked key (asterisks / dots), before the plain form below.
      .replace(/\bsk-[A-Za-z0-9_*.-]{4,}/g, REDACTED)
      .replace(/\b(sk|xai|pk|rk|sess|AIza)[-_][A-Za-z0-9_-]{6,}/g, REDACTED)
      .replace(/\bAIza[A-Za-z0-9_-]{10,}/g, REDACTED)
      .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(\.[A-Za-z0-9_-]+)?/g, REDACTED)
      .replace(/[A-Za-z0-9_\-+/=]{32,}/g, REDACTED)
  );
}

/** A scrubbed, one-line excerpt of at most `max` characters. */
export function scrubbedExcerpt(text: string, max = 200): string {
  const one = scrubSecrets(text).replace(/\s+/g, " ").trim();
  return one.length > max ? `${one.slice(0, max - 1)}…` : one;
}

/**
 * What we keep of a provider's error answer: the HTTP status, the error
 * type / code when the body is JSON ({ error: { type, code } }), and a
 * scrubbed excerpt (≤ 200 chars). Never the raw body.
 */
export function providerErrorSummary(status: number, body: string): string {
  let type: string | null = null;
  let code: string | null = null;
  try {
    const parsed = JSON.parse(body) as { error?: { type?: unknown; code?: unknown } };
    const short = (v: unknown) =>
      typeof v === "string" && /^[A-Za-z0-9_.:-]{1,64}$/.test(v) && scrubSecrets(v) === v ? v : null;
    type = short(parsed?.error?.type);
    code = short(parsed?.error?.code);
  } catch {
    // Not JSON: the excerpt alone.
  }
  const parts = [`status=${status}`];
  if (type) parts.push(`type=${type}`);
  if (code) parts.push(`code=${code}`);
  parts.push(`excerpt=${scrubbedExcerpt(body)}`);
  return parts.join(" ");
}
