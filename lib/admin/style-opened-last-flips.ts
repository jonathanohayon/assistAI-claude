// The style switch's last flip per (engine, key), for the /admin page ONLY —
// SERVER-ONLY (lib/db). It joins the admin's e-mail: the admin page is its
// one caller (app/admin/page.tsx); no tenant page, tenant route or client
// module may reach this file (scripts/tests/voice-style-opened-graph.test.ts
// walks the import graph of every app entry and asserts it).

import { eq, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { events, users } from "@/lib/db/schema";
import { STYLE_OPENED_EVENT } from "@/lib/voice/style-opened";
import {
  STYLE_OPENED_ENGINES,
  STYLE_OPENED_KEYS,
  isStyleOpenedEngine,
  isStyleOpenedKey,
  styleFlipSlot,
  type StyleOpenedLastFlips,
} from "@/lib/voice/style-opened-policy";

/**
 * The last flip of every (engine, key), from the latest
 * `voice_style_opened_changed` event of each; null = never flipped.
 */
export async function getStyleOpenedLastFlips(): Promise<StyleOpenedLastFlips> {
  const out: StyleOpenedLastFlips = {};
  for (const e of STYLE_OPENED_ENGINES) for (const k of STYLE_OPENED_KEYS) out[styleFlipSlot(e, k)] = null;
  const rows = await db
    .selectDistinctOn([sql`${events.metadata}->>'engine'`, sql`${events.metadata}->>'key'`], {
      engine: sql<string>`${events.metadata}->>'engine'`,
      key: sql<string>`${events.metadata}->>'key'`,
      to: sql<string>`${events.metadata}->>'to'`,
      adminId: sql<string | null>`${events.metadata}->>'adminId'`,
      at: events.createdAt,
      adminEmail: users.email,
    })
    .from(events)
    .leftJoin(users, eq(users.id, events.userId))
    .where(eq(events.event, STYLE_OPENED_EVENT))
    .orderBy(sql`${events.metadata}->>'engine'`, sql`${events.metadata}->>'key'`, sql`${events.createdAt} DESC`);
  for (const r of rows) {
    if (!isStyleOpenedEngine(r.engine) || !isStyleOpenedKey(r.key)) continue;
    out[styleFlipSlot(r.engine, r.key)] = {
      at: new Date(r.at).toISOString(),
      adminId: r.adminId ?? null,
      adminEmail: r.adminEmail ?? null,
      to: r.to === "open" ? "open" : "closed",
    };
  }
  return out;
}
