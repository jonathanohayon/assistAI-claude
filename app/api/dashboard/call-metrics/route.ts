import { and, desc, eq, gte, lte, SQL } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { requireAdmin, resolveTargetUserId } from "@/lib/api/auth-guards";
import { unverifiedRefusal } from "@/lib/api/verified-gate";
import { db } from "@/lib/db";
import { events } from "@/lib/db/schema";
import { eventsForViewer } from "@/lib/engine-visibility";

// GET /api/dashboard/call-metrics?period=24h|7d|30d&since=<iso>&until=<iso>&asUserId=<uuid>
//
// Renvoie les events `call_metrics` du tenant authentifié, filtrés par
// période. Utilisé par le LatencyChart de l'onglet Monitoring.
//
// `asUserId` permet à un admin d'auditer le monitoring d'un tenant cible
// (cf. /admin/users/[userId]/logs). Ignoré si le caller n'est pas admin.
//
// Format renvoyé : array de points latence — un par appel terminé, avec
// les 8 dimensions de latence (setup × 4, runtime × 4) + le total E2E.

const PERIOD_MS: Record<string, number> = {
  "1h": 60 * 60 * 1000,
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
};

// Forme partielle des metadata d'un event call_metrics — on lit
// défensivement, tout est optional pour gérer les appels où certaines
// métriques sont vides (greeting interrompu, transcription manquante…).
interface CallMetricsMetadata {
  setupMs?: {
    total?: number;
    connect?: number;
    sipWait?: number;
    configFetch?: number;
    sessionStart?: number;
  };
  greetingMs?: number;
  ttfaMs?: { mean?: number | null; p95?: number | null };
  serverEouDelayMs?: { mean?: number | null };
  serverFirstAudioDelayMs?: { mean?: number | null };
  transcriptionDelayMs?: { mean?: number | null };
  // Arrays par tour de conversation — utilisés par le drill-down chart.
  rawTtftMs?: number[];
  rawServerEouMs?: number[];
  rawServerTransMs?: number[];
  rawServerFirstAudioMs?: number[];
  toNumber?: string;
  topology?: {
    twilio?: string;
    worker?: string;
    web?: string;
    livekit?: string;
    /** Voice engine region (admin-only data). */
    engine?: string;
  };
}

export async function GET(req: NextRequest) {
  const r = await resolveTargetUserId(req);
  if ("unauthorized" in r) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if ("unverified" in r) {
    return unverifiedRefusal();
  }
  if ("forbidden" in r) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const url = req.nextUrl;
  const period = url.searchParams.get("period") ?? "24h";
  const sinceRaw = url.searchParams.get("since");
  const untilRaw = url.searchParams.get("until");

  // Construit la fenêtre temporelle. Priorité : since/until explicites,
  // sinon period preset, sinon 24h par défaut.
  const now = new Date();
  let sinceDate: Date;
  let untilDate: Date | null = null;
  if (sinceRaw) {
    const d = new Date(sinceRaw);
    sinceDate = Number.isNaN(d.getTime())
      ? new Date(now.getTime() - PERIOD_MS["24h"]!)
      : d;
  } else {
    const windowMs = PERIOD_MS[period] ?? PERIOD_MS["24h"]!;
    sinceDate = new Date(now.getTime() - windowMs);
  }
  if (untilRaw) {
    const d = new Date(untilRaw);
    if (!Number.isNaN(d.getTime())) untilDate = d;
  }

  const conditions: SQL[] = [
    eq(events.userId, r.userId),
    eq(events.event, "call_metrics"),
    gte(events.createdAt, sinceDate),
  ];
  if (untilDate) conditions.push(lte(events.createdAt, untilDate));

  const rows = await db
    .select({
      id: events.id,
      createdAt: events.createdAt,
      metadata: events.metadata,
    })
    .from(events)
    .where(and(...conditions))
    .orderBy(desc(events.createdAt))
    .limit(500);

  const viewerIsAdmin = (await requireAdmin()).ok;
  const points = rows.map((row) => {
    const raw = (row.metadata ?? {}) as CallMetricsMetadata;
    // An owner reads the row through THE tenant filter (lib/engine-visibility.ts
    // eventsForViewer: call_metrics keeps its validated durations only); the
    // admin reads the stored row. Only the origin is derived from the stored
    // row, as one of two words.
    const [viewed] = eventsForViewer([{ event: "call_metrics", metadata: raw as unknown }], viewerIsAdmin);
    const m = (viewed?.metadata ?? {}) as CallMetricsMetadata;
    const setup = m.setupMs ?? {};
    const ttfa = m.ttfaMs?.mean ?? null;
    const ttfaP95 = m.ttfaMs?.p95 ?? null;
    const eou = m.serverEouDelayMs?.mean ?? null;
    const firstAudio = m.serverFirstAudioDelayMs?.mean ?? null;
    const trans = m.transcriptionDelayMs?.mean ?? null;
    const greeting = m.greetingMs ?? null;

    // Total E2E = TTFA mean (latence perçue par l'utilisateur, moyennée
    // sur les tours de l'appel). Si pas mesuré (appel court sans turn
    // user), on retombe sur greetingMs (latence init).
    const totalE2eMs = ttfa ?? greeting ?? null;

    return {
      id: row.id,
      timestamp: row.createdAt.toISOString(),
      // Origin SIP vs Web inférée depuis la présence d'un toNumber SIP
      origin: raw.toNumber ? "sip" : "web",
      // 8 hops + total
      latencies: {
        // 1. Phone/web → worker (signaling propagation)
        phoneToWorker: setup.sipWait ?? null,
        // 2. Worker → call server (room connect handshake)
        workerToCallServer: setup.connect ?? null,
        // 3. Worker → web (HTTP /api/agent/config)
        workerToWebConfig: setup.configFetch ?? null,
        // 4. Worker → OpenAI Realtime (WS handshake)
        workerToEngine: setup.sessionStart ?? null,
        // 5. Greeting full latency (config done → 1st audio chunk audible)
        greeting: greeting,
        // 6. Transcription (user speech committed → STT done)
        transcription: trans,
        // 7. EOU (user speech stopped → response.created LLM start)
        endOfUtterance: eou,
        // 8. First audio (response.created → 1st audio chunk OpenAI)
        firstAudio: firstAudio,
      },
      // Métriques candidates pour l'axe Y (sélectionnable côté UI)
      yMetrics: {
        ttfa,
        p95: ttfaP95,
        greeting,
      },
      // Per-turn raw arrays — pour le drill-down line chart.
      // Indice = numéro de tour, ordre chronologique.
      perTurn: {
        ttft: Array.isArray(m.rawTtftMs) ? m.rawTtftMs : [],
        eou: Array.isArray(m.rawServerEouMs) ? m.rawServerEouMs : [],
        transcription: Array.isArray(m.rawServerTransMs)
          ? m.rawServerTransMs
          : [],
        firstAudio: Array.isArray(m.rawServerFirstAudioMs)
          ? m.rawServerFirstAudioMs
          : [],
      },
      // Défaut : TTFA mean = ce qu'on affiche actuellement
      totalE2eMs,
      // Topologie infra — où tourne chaque composant. Fallback sur les
      // env vars locales si l'event n'a pas été emis avec topology
      // (anciens appels pré-2026-05-18).
      // Infra topology names the AI supplier: admin-only.
      topology: !viewerIsAdmin ? undefined : topologyForChart(m.topology) ?? {
        twilio: process.env.INFRA_TWILIO_EDGE ?? "unknown",
        worker: process.env.INFRA_WORKER_REGION ?? "unknown",
        web: process.env.INFRA_WEB_REGION ?? "unknown",
        livekit: process.env.INFRA_LIVEKIT_REGION ?? "unknown",
        engine: process.env.INFRA_OPENAI_REGION ?? "unknown",
      },
    };
  });

  return NextResponse.json({
    points: points.reverse(), // chrono ascending pour le chart
    serverTime: now.toISOString(),
    sinceMs: sinceDate.getTime(),
    untilMs: (untilDate ?? now).getTime(),
  });
}


/** Stored per-call topology (worker event) → chart shape: the engine region under a neutral key. */
function topologyForChart(t: Record<string, string | undefined> | undefined) {
  if (!t) return undefined;
  const { openai, ...rest } = t;
  return { ...rest, ...(openai !== undefined || t.engine !== undefined ? { engine: t.engine ?? openai } : {}) };
}
