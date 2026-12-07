import { NextRequest, NextResponse } from "next/server";

import { requireAdmin } from "@/lib/api/auth-guards";
import { flipStyleOpened } from "@/lib/voice/style-opened";
import { parseStyleFlip } from "@/lib/voice/style-opened-policy";

// /api/admin/voice-style-opened — ADMIN ONLY. The style switch: opens or
// closes ONE gated style control (warmth / emotion) to tenants on ONE engine
// (app_settings "voice_style_opened_v1", lib/voice/style-opened.ts), without
// a release: the next request's getStyleOpened() sees it.
//
// PUT — body `{ engine: "openai" | "gemini" | "xai", key: "warmth" | "emotion",
// open: boolean }`. Anything else → 400 naming the offending fields, nothing
// written. A change writes the set and ONE admin-only event
// `voice_style_opened_changed` { engine, key, from, to, adminId }; an
// unchanged flip writes no event. Closing only hides the control: stored
// voices are never touched.
export async function PUT(req: NextRequest) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;
  const body = (await req.json().catch(() => null)) as unknown;
  const parsed = parseStyleFlip(body);
  if (!parsed.ok) return NextResponse.json({ error: "invalid_style_flip", fields: parsed.fields }, { status: 400 });
  const r = await flipStyleOpened(parsed.value, guard.admin.id);
  return NextResponse.json({ ok: true, changed: r.changed, from: r.from, to: r.to, opened: r.opened });
}
