// « Never a substring number check » (house rule): a regex over JSON.stringify(x) for bare digits
// can match inside an unrelated number (a timestamp like 1797465155595 contains « 1555 »). This
// helper checks the PARSED value instead: every object KEY and every STRING leaf, never a number
// (timestamps and counts are numbers; a leaked phone or name would be a string or a key).
// Pure, import-free.

/** Every object key and every string leaf of `v` (recursively), in document order. Numbers are skipped. */
export function leafStrings(v: unknown): string[] {
  const out: string[] = [];
  const walk = (x: unknown): void => {
    if (typeof x === "string") out.push(x);
    else if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === "object") {
      for (const [k, val] of Object.entries(x as Record<string, unknown>)) {
        out.push(k);
        walk(val);
      }
    }
  };
  walk(v);
  return out;
}

/** The keys / string leaves of `v` that contain `needle` (empty = clean). */
export function leavesContaining(v: unknown, needle: string): string[] {
  return leafStrings(v).filter((s) => s.includes(needle));
}

/** `text` parsed as JSON when it is JSON, else the text itself as one string leaf. */
export function parsedOrText(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return text;
  }
}
