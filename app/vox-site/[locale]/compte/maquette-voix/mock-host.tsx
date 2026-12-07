"use client";
// MOCK host for the « Voix et style » block (mock data only; see page.tsx).
// Views: tenant (OpenAI: Débit only), grok (no scale), admin (Chaleur /
// Expressivité « en test »), preset (an old preset's pair, no « par défaut »),
// wizard (the « Personnaliser le style » fold).
import { useState } from "react";

import type { VoxLocale } from "@/components/vox/locales";
import { VoiceStyleBlock, type CallLanguage, type EngineOption, type StyleKey, type VoiceStyleValue } from "@/components/vox/VoiceStyleBlock";
import type { VoxVoiceChoice } from "@/components/vox/voices";

export type MockView = "tenant" | "grok" | "admin" | "preset" | "wizard";

const VOICES: VoxVoiceChoice = {
  current: "mock-v1",
  options: [
    { id: "mock-v1", number: 1, gender: "f", recommended: true, sampleUrl: "/mock/sample-1.mp3" },
    { id: "mock-v2", number: 2, gender: "m", recommended: true, sampleUrl: "/mock/sample-2.mp3" },
    { id: "mock-v3", number: 3, gender: "f", recommended: false },
    { id: "mock-v4", number: 4, gender: "m", recommended: false, sampleUrl: "/mock/sample-4.mp3" },
  ],
};

const ENGINES: EngineOption[] = [
  { id: "openai", name: "OpenAI Realtime", model: "gpt-realtime", measured: { ms: 1400, at: "2026-12-03T10:00:00.000Z" } },
  { id: "xai", name: "Grok Voice", model: "grok-voice", measured: null },
];

// The catalogue decides which languages a voice + engine speak (mock: Grok lacks Hebrew here).
const LANGS: Record<string, CallLanguage[]> = { openai: ["fr", "en", "he", "es", "ar", "ru"], xai: ["fr", "en", "es", "ar", "ru"] };

function scalesFor(view: MockView, engine: string): { key: StyleKey; inTest?: boolean }[] {
  const speed = engine === "openai" ? [{ key: "speed" as const }] : [];
  if (view === "admin" || view === "preset") return [...speed, { key: "warmth", inTest: true }, { key: "emotion", inTest: true }];
  return speed;
}

export function VoiceStyleMockHost({ locale, view }: { locale: VoxLocale; view: MockView }) {
  const [voiceId, setVoiceId] = useState("mock-v1");
  const [engine, setEngine] = useState(view === "grok" ? "xai" : "openai");
  const [preset, setPreset] = useState(view === "preset");
  const [style, setStyle] = useState<VoiceStyleValue>(view === "preset" ? { speed: null, warmth: 1, emotion: 1 } : { speed: null, warmth: null, emotion: null });
  const [lang, setLang] = useState<CallLanguage>("fr");
  const languages = LANGS[engine] ?? ["fr"];
  return (
    <div className="vx-wrap vx-account__wrap" data-mock-view={view}>
      <p className="vx-note" data-mock-banner>
        MOCK · {view}
      </p>
      <VoiceStyleBlock
        locale={locale}
        idPrefix="mock"
        voiceChoice={VOICES}
        voiceId={voiceId}
        scales={scalesFor(view, engine)}
        style={style}
        presetActive={preset}
        languages={languages}
        language={languages.includes(lang) ? lang : languages[0]!}
        engines={ENGINES}
        engineId={engine}
        timeZone="Europe/Paris"
        folded={view === "wizard"}
        onVoice={setVoiceId}
        onStyle={(next) => {
          setStyle(next);
          setPreset(false);
        }}
        onLanguage={setLang}
        onEngine={setEngine}
      />
    </div>
  );
}
