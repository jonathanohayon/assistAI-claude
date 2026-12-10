// The verdict of 92-switches' save check, pure (unit-tested in
// scripts/tests/switch-save-diff.test.ts): one switch saved on, then back,
// through the form's dock; the two saves must make the SAME writes (method +
// path) and differ in at least one flipped boolean. Other differences are
// listed (printed by the suite), never hidden. Import-free.

export type Write = { method: string; path: string; body: unknown };

/** Leaves of a JSON value, path → value. */
export function leaves(v: unknown, at = "", out = new Map<string, unknown>()): Map<string, unknown> {
  if (v && typeof v === "object") for (const [k, x] of Object.entries(v as Record<string, unknown>)) leaves(x, at ? `${at}.${k}` : k, out);
  else out.set(at, v);
  return out;
}

export function saveDiff(a: Write[], b: Write[]): { flipped: string[]; other: string[]; sameWrites: boolean } {
  const key = (w: Write) => `${w.method} ${w.path}`;
  const sameWrites = a.map(key).sort().join() === b.map(key).sort().join();
  const flipped: string[] = [];
  const other: string[] = [];
  for (const wa of a) {
    const wb = b.find((x) => key(x) === key(wa));
    if (!wb) continue;
    const la = leaves(wa.body);
    const lb = leaves(wb.body);
    for (const p of new Set([...la.keys(), ...lb.keys()])) {
      const x = la.get(p);
      const y = lb.get(p);
      if (x === y) continue;
      if (typeof x === "boolean" && typeof y === "boolean") flipped.push(`${key(wa)} ${p}: ${x} → ${y}`);
      else other.push(`${key(wa)} ${p}: ${JSON.stringify(x)} → ${JSON.stringify(y)}`);
    }
  }
  return { flipped, other, sameWrites };
}

/** The suite's verdict line, or null when the two saves are right. */
export function saveProblem(a: Write[], b: Write[]): string | null {
  const list = (ws: Write[]) => ws.map((w) => `${w.method} ${w.path}`).join(", ") || "none";
  if (!a.length) return "the dock's save made no write request";
  const d = saveDiff(a, b);
  if (!d.sameWrites) return `the two saves made different writes (${list(a)} vs ${list(b)})`;
  if (!d.flipped.length) return `the two saves differ in no boolean (${d.other.join("; ") || "identical bodies"})`;
  return null;
}
