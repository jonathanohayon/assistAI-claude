"use client";

import { useEffect, useState } from "react";

import { formatConfigFallbacksLine, formatLanguageRowsLine, formatRetiringModelLine } from "@/lib/admin/retiring-model-line";
import {
  formatStaleNumbersLine,
  formatVoiceCountsLine,
  isVoiceCountsResponse,
  type VoiceCountsResponse,
} from "@/lib/admin/voice-counts-policy";

// One read-only line on the admin console: three counts about the
// receptionist voices, from GET /api/admin/voice-counts (counts only, no
// account is named). The copy comes from the server page (messages
// AdminVoiceCounts, the admin console renders in French).

// The fifth value (the carrier's numbers): « Numéros : {n} … », or the
// « vérification non faite au dernier passage » sentence when the last run
// skipped the check (staleNumbers null), appended after the voice counts.
export type VoiceCountsCopy = { line: string; loading: string; error: string; numbers: string; numbersNotChecked: string; retiringModel: string; configFallbacks: string; languageRows: string; languageRowsInvalid: string };

export function VoiceCountsLine({ copy }: { copy: VoiceCountsCopy }) {
  const [counts, setCounts] = useState<VoiceCountsResponse | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    fetch("/api/admin/voice-counts", { cache: "no-store" })
      .then(async (res) => {
        const body = res.ok ? ((await res.json().catch(() => null)) as unknown) : null;
        if (!live) return;
        if (isVoiceCountsResponse(body)) setCounts(body);
        else setFailed(true);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, []);

  const text = counts
    ? `${formatVoiceCountsLine(copy.line, counts)} · ${formatStaleNumbersLine(copy, counts.staleNumbers)} · ${formatRetiringModelLine(copy.retiringModel, counts.retiringModel)} · ${formatConfigFallbacksLine(copy.configFallbacks, counts.configFallbacks30d)} · ${formatLanguageRowsLine(copy, counts.languageRows)}`
    : failed
      ? copy.error
      : copy.loading;
  return (
    <p
      className="rounded-2xl border border-[var(--color-border)] bg-white px-4 py-3 text-xs leading-relaxed text-[var(--color-muted-foreground)] shadow-sm"
      data-voice-counts
    >
      {text}
    </p>
  );
}
