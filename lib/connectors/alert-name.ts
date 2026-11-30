// A connector's name for an ADMIN alert body only (never served to the
// worker, never logged). SERVER-ONLY. The engine × language alert names the
// connector whose pinned engine put a call on the language fallback
// (lib/engine-language-guard-load.ts). Fail-open: a failed read → null (the
// caller then names the connector by its id).

import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { connectors } from "@/lib/db/schema";

/** One line, bounded: an alert body must stay readable whatever the name holds. */
export function alertSafeName(name: string): string {
  return name.replace(/\s+/g, " ").trim().slice(0, 80);
}

export async function connectorNameForAlert(connectorId: string): Promise<string | null> {
  try {
    const [row] = await db.select({ name: connectors.name }).from(connectors).where(eq(connectors.id, connectorId)).limit(1);
    const name = row ? alertSafeName(row.name) : "";
    return name || null;
  } catch {
    return null;
  }
}
