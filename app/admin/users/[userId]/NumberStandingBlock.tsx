import { AdminBadge } from "@/app/[locale]/dashboard/config/shared-ui";
import type { NumberStandingView } from "@/lib/admin/number-standing-view";
import voxFr from "@/messages/vox/fr.json";

import { FreshTrialControl } from "./FreshTrialControl";

/** The sentence the tenant sees in the vox wizard (French): its own key under Vox.account.wizard.number. */
export function tenantNumberSentence(key: string | null): string | null {
  if (!key) return null;
  let node: unknown = voxFr.Vox.account.wizard.number;
  for (const part of key.split(".")) node = node && typeof node === "object" ? (node as Record<string, unknown>)[part] : undefined;
  return typeof node === "string" ? node : null;
}

/**
 * Admin-only, READ-ONLY (but for the fresh-trial button): why this account
 * can or cannot take a phone number, from the claim gate's own facts
 * (lib/connectors/number-cost.ts loadAdminNumberStanding →
 * lib/admin/number-standing-view.ts). Rendered by the admin Connect page,
 * behind requireAdminPage.
 */
export function NumberStandingBlock({ userId, siteName, view }: { userId: string; siteName: string; view: NumberStandingView }) {
  const sentence = tenantNumberSentence(view.tenantKey);
  return (
    <section
      aria-labelledby="number-standing-title"
      data-number-standing={view.verdict.kind}
      className="mb-6 rounded-2xl border border-[var(--color-border)] bg-white/80 p-4 text-sm text-[var(--color-foreground)]"
    >
      <h2 id="number-standing-title" className="mb-3 flex items-center gap-2 text-base font-semibold">
        Numéro de téléphone : droit du compte <AdminBadge size="xs" />
      </h2>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
        {view.lines.map((l) => (
          <div key={l.label} className="contents">
            <dt className="text-[var(--color-muted-foreground)]">{l.label}</dt>
            <dd className="font-mono">{l.value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-3 font-semibold" data-verdict={view.verdict.kind === "refused" ? view.verdict.code : view.verdict.kind}>
        {view.verdictText}
      </p>
      {sentence && (
        <p className="mt-1 text-xs" data-tenant-sentence="">
          {view.verdict.kind === "refused" ? "Le client voit dans l'assistant : " : "Le client voit sous le numéro : "}« {sentence} »
        </p>
      )}
      {view.freshTrial && (
        <div className="mt-3">
          <FreshTrialControl userId={userId} siteName={siteName} />
        </div>
      )}
    </section>
  );
}
