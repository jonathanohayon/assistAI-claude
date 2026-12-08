// Synthèse offline de l'opener via l'API Realtime OpenAI (GA), avec la MÊME
// voix que le live → match exact (les voix marin/cedar n'existent pas dans le
// TTS standalone). Server-only. Renvoie un PCM16 24kHz mono normalisé.
//
// Protocole GA vérifié empiriquement (2026-06-04) :
//   - wss://api.openai.com/v1/realtime?model=<model>, header Authorization seul
//     (PAS de header OpenAI-Beta — la shape beta est désactivée).
//   - session.update : { session: { type:"realtime", output_modalities:["audio"],
//       audio:{ output:{ voice, format:{ type:"audio/pcm", rate:24000 } } } } }
//   - conversation.item.create (role user, input_text) + response.create.
//   - audio = events `response.output_audio.delta` (delta base64 PCM16) ;
//     fin = `response.done`.

import WebSocket from "ws";

const OPENAI_WS = "wss://api.openai.com/v1/realtime";
const SAMPLE_RATE = 24000;

const READ_ALOUD =
  "Tu lis À VOIX HAUTE, mot pour mot, exactement le texte que l'utilisateur te donne. N'ajoute rien, ne reformule pas, ne commente pas.";

export interface RenderOptions {
  text: string;
  voice: string;
  model: string;
  /** Voice samples only (V7): how to say it (style preset line). */
  tone?: string;
  /** Voice samples only (V7): output speed (style factor). */
  speed?: number;
}

/**
 * The token usage a Realtime session reports on `response.done`
 * (response.usage): totals + the text / audio breakdown when present.
 * Numbers only: never a prompt, never a header.
 */
export interface RenderUsage {
  totalTokens?: number;
  inputTokens?: number;
  outputTokens?: number;
  input?: { textTokens?: number; audioTokens?: number; cachedTokens?: number };
  output?: { textTokens?: number; audioTokens?: number };
}

export interface RenderResult {
  pcm: Buffer;
  sampleRate: number;
  /** response.done's usage; absent when the event carries none. */
  usage?: RenderUsage;
}

const num = (x: unknown): number | undefined => (typeof x === "number" && Number.isFinite(x) && x >= 0 ? x : undefined);
const compact = <T extends object>(o: T): T | undefined => {
  const out = Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
  return Object.keys(out).length ? out : undefined;
};

/** The usage of a `response.done` event (numbers only), or undefined. */
export function usageOfResponseDone(ev: unknown): RenderUsage | undefined {
  const u = (ev as { response?: { usage?: Record<string, unknown> } } | null)?.response?.usage;
  if (!u || typeof u !== "object") return undefined;
  const inD = (u.input_token_details ?? {}) as Record<string, unknown>;
  const outD = (u.output_token_details ?? {}) as Record<string, unknown>;
  return compact<RenderUsage>({
    totalTokens: num(u.total_tokens),
    inputTokens: num(u.input_tokens),
    outputTokens: num(u.output_tokens),
    input: compact({ textTokens: num(inD.text_tokens), audioTokens: num(inD.audio_tokens), cachedTokens: num(inD.cached_tokens) }),
    output: compact({ textTokens: num(outD.text_tokens), audioTokens: num(outD.audio_tokens) }),
  });
}

/**
 * The session.update sent to the Realtime API. Without `tone`/`speed` it is
 * byte-identical to the opener's (tested): the greeting is unaffected.
 */
export function renderSessionUpdate(opts: RenderOptions): Record<string, unknown> {
  return {
    type: "session.update",
    session: {
      type: "realtime",
      output_modalities: ["audio"],
      audio: {
        output: {
          voice: opts.voice,
          format: { type: "audio/pcm", rate: SAMPLE_RATE },
          ...(opts.speed !== undefined && opts.speed !== 1 ? { speed: opts.speed } : {}),
        },
      },
      // Contrainte forte : l'agent ne fait QUE lire le texte fourni.
      instructions: opts.tone ? `${READ_ALOUD} Ton : ${opts.tone}` : READ_ALOUD,
    },
  };
}

export async function renderOpenerAudio(opts: RenderOptions): Promise<RenderResult> {
  const key = process.env.OPENAI_API_KEY;
  if (!key) throw new Error("OPENAI_API_KEY manquant");

  const url = `${OPENAI_WS}?model=${encodeURIComponent(opts.model)}`;
  const ws = new WebSocket(url, { headers: { Authorization: `Bearer ${key}` } });
  const chunks: Buffer[] = [];

  return await new Promise((resolve, reject) => {
    let settled = false;
    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        ws.close();
      } catch {
        /* noop */
      }
      fn();
    };
    const fail = (e: unknown) =>
      done(() => reject(e instanceof Error ? e : new Error(String(e))));
    const timer = setTimeout(() => fail(new Error("render timeout")), 20000);

    ws.on("open", () => {
      ws.send(JSON.stringify(renderSessionUpdate(opts)));
      ws.send(
        JSON.stringify({
          type: "conversation.item.create",
          item: {
            type: "message",
            role: "user",
            content: [
              {
                type: "input_text",
                text: `Lis ceci textuellement :\n"""\n${opts.text}\n"""`,
              },
            ],
          },
        }),
      );
      ws.send(JSON.stringify({ type: "response.create" }));
    });

    ws.on("message", (raw) => {
      let ev: { type?: string; delta?: string };
      try {
        ev = JSON.parse(raw.toString());
      } catch {
        return;
      }
      if (ev.type === "response.output_audio.delta" && ev.delta) {
        chunks.push(Buffer.from(ev.delta, "base64"));
      } else if (ev.type === "response.done") {
        if (!chunks.length) return fail(new Error("aucun audio généré"));
        const usage = usageOfResponseDone(ev);
        done(() =>
          resolve({
            pcm: normalizeLoudness(Buffer.concat(chunks)),
            sampleRate: SAMPLE_RATE,
            ...(usage ? { usage } : {}),
          }),
        );
      } else if (ev.type === "error") {
        fail(new Error("realtime error: " + raw.toString().slice(0, 200)));
      }
    });

    ws.on("error", fail);
    ws.on("close", () => fail(new Error("WS fermée avant la fin de l'audio")));
  });
}

/**
 * Normalise le RMS du PCM16 vers une cible (évite un saut de volume entre
 * l'amorce pré-générée et l'audio live du modèle).
 */
function normalizeLoudness(pcm: Buffer, targetRms = 3000): Buffer {
  const n = Math.floor(pcm.length / 2);
  if (n === 0) return pcm;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const s = pcm.readInt16LE(i * 2);
    sum += s * s;
  }
  const rms = Math.sqrt(sum / n);
  if (rms < 1) return pcm;
  const gain = Math.min(8, targetRms / rms);
  if (Math.abs(gain - 1) < 0.05) return pcm;
  const out = Buffer.alloc(pcm.length);
  for (let i = 0; i < n; i++) {
    const v = Math.max(
      -32768,
      Math.min(32767, Math.round(pcm.readInt16LE(i * 2) * gain)),
    );
    out.writeInt16LE(v, i * 2);
  }
  return out;
}
