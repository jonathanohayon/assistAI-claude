// What may be said of a database error. Pure: no import, the logger uses it.

/** The code of a database error (Postgres's, or the driver's), and the constraint it names; never its text. */
export function databaseFault(e: unknown): { code: string; constraint: string | null } {
  for (let x: unknown = e, depth = 0; x && typeof x === "object" && depth < 5; x = (x as { cause?: unknown }).cause, depth++) {
    const { code, constraint_name: name } = x as { code?: unknown; constraint_name?: unknown };
    if (typeof code === "string" && /^[A-Z0-9_]{1,40}$/.test(code)) return { code, constraint: typeof name === "string" ? name : null };
  }
  return { code: "unknown", constraint: null };
}
