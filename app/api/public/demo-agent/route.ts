import { NextResponse } from "next/server";

import { publicDemo } from "@/lib/demo-agent/public";
import { publishedDemo } from "@/lib/demo-agent/published";

export const dynamic = "force-dynamic";

// GET /api/public/demo-agent — PUBLIC, no auth: the demo agent's example questions and its short name, for the
// site's chips: { questions: { fr: [{ id, text }], en }, label: { fr, en } }. An id goes back as `question` to
// POST /api/public/agent-test. Never the text, an answer or a date. Read from memory (30 s); nothing published,
// or nothing readable, → the coffee shop's.
export async function GET() {
  return NextResponse.json(publicDemo(await publishedDemo.get()), { headers: { "Cache-Control": "no-store" } });
}
