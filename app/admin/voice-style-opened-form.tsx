"use client";

import { useState, useTransition } from "react";
import type { OpenedStyles } from "@/lib/voice/style-opened-policy";

import {
  STYLE_OPENED_ENGINES,
  STYLE_OPENED_KEYS,
  isStyleOpened,
  styleFlipSlot,
  type StyleOpenedEngine,
  type StyleOpenedKey,
  type StyleOpenedLastFlip,
  type StyleOpenedLastFlips,
} from "@/lib/voice/style-opened-policy";

// The style switch (admin only): per engine, warmth / emotion « ouvert aux
// clients ». Each click flips ONE (engine, key) at once through
// PUT /api/admin/voice-style-opened (no save button: every flip is audited on
// its own). Beside each box: when and by whom it was last flipped.

const ENGINE_LABELS: Record<StyleOpenedEngine, string> = {
  openai: "OpenAI",
  gemini: "Gemini",
  xai: "xAI (Grok)",
};

const KEY_LABELS: Record<StyleOpenedKey, string> = {
  warmth: "Chaleur",
  emotion: "Expressivité",
};

// A fixed zone: the server render and the browser print the same text.
const WHEN = new Intl.DateTimeFormat("fr-FR", {
  timeZone: "Asia/Jerusalem",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

/** « jamais », or « ouvert le 07/12/2026 14:03 par admin@example.com ». */
export function lastFlipText(flip: StyleOpenedLastFlip | null): string {
  if (!flip) return "jamais";
  const who = flip.adminEmail ?? flip.adminId ?? "inconnu";
  return `${flip.to === "open" ? "ouvert" : "fermé"} le ${WHEN.format(new Date(flip.at))} par ${who}`;
}

export function VoiceStyleOpenedForm({
  initialOpened,
  initialLastFlips,
  currentAdmin,
}: {
  initialOpened: OpenedStyles;
  initialLastFlips: StyleOpenedLastFlips;
  currentAdmin: { id: string; email: string | null };
}) {
  const [opened, setOpened] = useState<OpenedStyles>(initialOpened);
  const [lastFlips, setLastFlips] = useState<StyleOpenedLastFlips>(initialLastFlips);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const flip = (engine: StyleOpenedEngine, key: StyleOpenedKey, open: boolean) => {
    setError(null);
    startTransition(async () => {
      const res = await fetch("/api/admin/voice-style-opened", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ engine, key, open }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        changed?: boolean;
        to?: "open" | "closed";
        opened?: OpenedStyles;
      };
      if (!res.ok || !data.opened) {
        setError(data?.error ?? "Erreur");
        return;
      }
      setOpened(data.opened);
      if (data.changed) {
        setLastFlips((m) => ({
          ...m,
          [styleFlipSlot(engine, key)]: {
            at: new Date().toISOString(),
            adminId: currentAdmin.id,
            adminEmail: currentAdmin.email,
            to: data.to === "open" ? "open" : "closed",
          },
        }));
      }
    });
  };

  return (
    <div className="rounded-3xl border border-[var(--color-border)] bg-white p-6 shadow-sm sm:p-8">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-[var(--color-primary)]">
            Voix · styles en test
          </p>
          <h3 className="mt-1 font-display text-base text-[var(--color-foreground)]">
            Styles ouverts aux clients
          </h3>
        </div>
        <span className="whitespace-nowrap rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-700 ring-1 ring-inset ring-emerald-200">
          Live · prochaine requête
        </span>
      </div>
      <p className="mb-4 text-xs leading-relaxed text-[var(--color-muted-foreground)]">
        Par moteur, ouvre la Chaleur et l&apos;Expressivité aux clients une fois
        validées à l&apos;oreille. Fermer ne fait que masquer le réglage : les
        voix déjà enregistrées ne sont jamais modifiées.
      </p>

      <div className="-mx-2 overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wider text-[var(--color-muted-foreground)]">
              <th className="px-2 py-2 font-medium">Moteur</th>
              {STYLE_OPENED_KEYS.map((k) => (
                <th key={k} className="px-2 py-2 font-medium">
                  {KEY_LABELS[k]}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {STYLE_OPENED_ENGINES.map((engine) => (
              <tr key={engine} className="border-t border-[var(--color-border)]/60">
                <td className="px-2 py-3 align-top font-medium text-[var(--color-foreground)]">
                  {ENGINE_LABELS[engine]}
                </td>
                {STYLE_OPENED_KEYS.map((key) => {
                  const checked = isStyleOpened(opened, engine, key);
                  const slot = styleFlipSlot(engine, key);
                  return (
                    <td key={key} className="px-2 py-3 align-top">
                      <label className="inline-flex cursor-pointer items-center gap-2">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={isPending}
                          onChange={() => flip(engine, key, !checked)}
                          data-slot={slot}
                          className="h-4 w-4 rounded border-[var(--color-border)] text-[var(--color-primary)] focus:ring-2 focus:ring-[var(--color-primary)]/30"
                        />
                        <span className="text-xs text-[var(--color-foreground)]">ouvert aux clients</span>
                      </label>
                      <div
                        className="mt-1 text-[11px] leading-relaxed text-[var(--color-muted-foreground)]"
                        data-last-flip={slot}
                      >
                        Dernier changement : {lastFlipText(lastFlips[slot] ?? null)}
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {error ? (
        <p className="mt-3 text-xs font-medium text-[var(--color-destructive)]">{error}</p>
      ) : null}
    </div>
  );
}
