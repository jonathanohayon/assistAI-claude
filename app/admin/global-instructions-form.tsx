"use client";

import { useState, useTransition } from "react";

import { looksLikeInstruction } from "@/lib/old-default-greetings";
import { PLANS, type PlanKey } from "@/lib/plans";

const PLACEHOLDER_GLOBAL = `# Règles transverses appliquées à chaque appel pour ce plan

Ton :
- Empathique et chaleureuse
- Réponses courtes (1-2 phrases max)

Anti-silence :
Avant d'appeler un tool, dire à voix haute "Je consulte tout ça, deux secondes...".

…etc.`;

const PLACEHOLDER_TEMPLATE = `# Persona par défaut pour tout nouveau tenant

Tu es **<Nom>**, secrétaire chaleureuse du centre **<Nom du centre>**.
…

Le tenant pourra personnaliser depuis son dashboard. Laisse vide pour
utiliser la persona neutre (sans fait d'aucun client), dans la langue du compte.`;

const PLACEHOLDER_SUMMARY = `# System prompt OpenAI pour générer le résumé WhatsApp post-appel

Génère un objet JSON :
{
  "summary": "résumé factuel en 3-6 lignes",
  "for_client": "message WhatsApp client. Ton chaleureux, courte signature.",
  "for_owner": "message WhatsApp owner. Factuel : prénom, motif, action, RDV, tel."
}

Règles :
- Si l'appel n'a abouti à rien → for_client peut être un remerciement.
- Si la personne qui appelle parle hébreu → for_client en hébreu.
- Sois sobre, pas d'emojis (sauf 1 en fin de for_client).
- UNIQUEMENT le JSON, rien d'autre.

Laisse vide pour utiliser le prompt par défaut.`;

const PLACEHOLDER_GREETING = `Bonjour, comment puis-je vous aider ?

Laisse vide pour utiliser l'accueil automatique, dans la langue du compte.`;

export type GlobalInstructionsSection = "global" | "template" | "summary";

export function GlobalInstructionsForm({
  initialGlobalByPlan,
  initialTemplateByPlan,
  initialGreetingByPlan,
  initialSummaryPromptByPlan,
  /** Si fourni, n'affiche QUE cette sous-section (les 2 autres sont
   *  masquées via display:none mais conservent leur state pour pouvoir
   *  être sauvegardées sans avoir à les rouvrir). Utilisé par AdminShell
   *  qui split les 3 sous-sections en 3 tiles séparées. */
  section,
}: {
  initialGlobalByPlan: Record<PlanKey, string>;
  initialTemplateByPlan: Record<PlanKey, string>;
  initialGreetingByPlan: Record<PlanKey, string>;
  initialSummaryPromptByPlan: Record<PlanKey, string>;
  section?: GlobalInstructionsSection;
}) {
  const showGlobal = !section || section === "global";
  const showTemplate = !section || section === "template";
  const showSummary = !section || section === "summary";
  const [globalByPlan, setGlobalByPlan] =
    useState<Record<PlanKey, string>>(initialGlobalByPlan);
  const [templateByPlan, setTemplateByPlan] =
    useState<Record<PlanKey, string>>(initialTemplateByPlan);
  const [greetingByPlan, setGreetingByPlan] =
    useState<Record<PlanKey, string>>(initialGreetingByPlan);
  const [summaryByPlan, setSummaryByPlan] =
    useState<Record<PlanKey, string>>(initialSummaryPromptByPlan);
  // Onglet partagé entre les 2 sections (Règles communes + Template
  // d'inscription) — si l'admin édite la persona globale d'un plan, il
  // veut probablement éditer aussi le template du même plan dans la
  // foulée. Un seul switch = friction minimale.
  const [activePlan, setActivePlan] = useState<PlanKey>(PLANS[0].key);
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);
  const [isPending, startTransition] = useTransition();

  const onSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    startTransition(async () => {
      const res = await fetch("/api/admin/settings", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          globalInstructionsByPlan: globalByPlan,
          onboardingTemplateByPlan: templateByPlan,
          onboardingGreetingByPlan: greetingByPlan,
          summaryPromptByPlan: summaryByPlan,
        }),
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setError(data?.error ?? "Erreur");
        return;
      }
      setSavedAt(new Date().toLocaleTimeString("fr-FR"));
      setDirty(false);
    });
  };

  return (
    <form onSubmit={onSubmit} className="space-y-6">
      {/* Global system rules — applied at runtime to every tenant, per plan */}
      <div
        className="rounded-3xl border border-[var(--color-border)] bg-white p-6 shadow-sm sm:p-8"
        hidden={!showGlobal}
      >
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-[var(--color-primary)]">
              1 · Règles communes appliquées à chaque appel
            </p>
            <h3 className="mt-1 font-display text-base text-[var(--color-foreground)]">
              Préfixe du système · par plan
            </h3>
          </div>
          <span className="whitespace-nowrap rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-700 ring-1 ring-inset ring-emerald-200">
            Live · prochain appel
          </span>
        </div>
        <p className="mb-3 text-xs leading-relaxed text-[var(--color-muted-foreground)]">
          Ce texte est <strong>collé devant la persona du tenant</strong> au
          début de chaque appel, selon son plan. Idéal pour : ton général,
          anti-silence, format de réponse, règles légales spécifiques à un
          niveau d&apos;abonnement. Sauvegarde → s&apos;applique immédiatement.
        </p>

        {/* Plan tabs */}
        <div className="mb-3 inline-flex rounded-full border border-[var(--color-border)] bg-[var(--color-muted)]/40 p-1">
          {PLANS.map((p) => {
            const active = activePlan === p.key;
            const planDirty =
              globalByPlan[p.key] !== initialGlobalByPlan[p.key];
            return (
              <button
                type="button"
                key={p.key}
                onClick={() => setActivePlan(p.key)}
                className={`relative inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? "bg-white text-[var(--color-foreground)] shadow-sm ring-1 ring-[var(--color-border)]"
                    : "text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)]"
                }`}
              >
                {p.name}
                {planDirty && (
                  <span
                    aria-hidden
                    className="h-1.5 w-1.5 rounded-full bg-[var(--color-warning)]"
                  />
                )}
              </button>
            );
          })}
        </div>

        <textarea
          value={globalByPlan[activePlan] ?? ""}
          onChange={(e) => {
            setGlobalByPlan((prev) => ({
              ...prev,
              [activePlan]: e.target.value,
            }));
            setDirty(true);
          }}
          rows={14}
          placeholder={PLACEHOLDER_GLOBAL}
          className="w-full rounded-xl border border-[var(--color-border)] bg-white px-3 py-2.5 font-mono text-xs leading-relaxed text-[var(--color-foreground)] shadow-xs transition-colors hover:border-[var(--color-primary)]/40 focus:border-[var(--color-primary)] focus:outline-none focus:ring-4 focus:ring-[var(--color-primary)]/15"
        />
      </div>

      {/* Onboarding template — seed for new tenants, per plan */}
      <div
        className="rounded-3xl border border-[var(--color-border)] bg-white p-6 shadow-sm sm:p-8"
        hidden={!showTemplate}
      >
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-[var(--color-primary)]">
              2 · Persona par défaut des nouveaux tenants
            </p>
            <h3 className="mt-1 font-display text-base text-[var(--color-foreground)]">
              Template d&apos;inscription · par plan
            </h3>
          </div>
          <span className="whitespace-nowrap rounded-full bg-amber-50 px-2.5 py-1 text-[11px] font-medium text-amber-800 ring-1 ring-inset ring-amber-200">
            Seed · nouveaux comptes uniquement
          </span>
        </div>
        <p className="mb-3 text-xs leading-relaxed text-[var(--color-muted-foreground)]">
          Copié dans la config d&apos;un tenant <strong>au moment de son
          inscription</strong>, selon le plan choisi. Personnalisable
          ensuite depuis son dashboard. Modifs ici n&apos;affectent{" "}
          <strong>pas</strong> les tenants déjà existants. Laisse vide pour
          utiliser la persona neutre, dans la langue du compte.
        </p>

        {/* Plan tabs (mirror du switcher Règles communes pour cohérence) */}
        <div className="mb-3 inline-flex rounded-full border border-[var(--color-border)] bg-[var(--color-muted)]/40 p-1">
          {PLANS.map((p) => {
            const active = activePlan === p.key;
            const planDirty =
              templateByPlan[p.key] !== initialTemplateByPlan[p.key] ||
              greetingByPlan[p.key] !== initialGreetingByPlan[p.key];
            return (
              <button
                type="button"
                key={p.key}
                onClick={() => setActivePlan(p.key)}
                className={`relative inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? "bg-white text-[var(--color-foreground)] shadow-sm ring-1 ring-[var(--color-border)]"
                    : "text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)]"
                }`}
              >
                {p.name}
                {planDirty && (
                  <span
                    aria-hidden
                    className="h-1.5 w-1.5 rounded-full bg-[var(--color-warning)]"
                  />
                )}
              </button>
            );
          })}
        </div>

        <textarea
          value={templateByPlan[activePlan] ?? ""}
          onChange={(e) => {
            setTemplateByPlan((prev) => ({
              ...prev,
              [activePlan]: e.target.value,
            }));
            setDirty(true);
          }}
          rows={14}
          placeholder={PLACEHOLDER_TEMPLATE}
          className="w-full rounded-xl border border-[var(--color-border)] bg-white px-3 py-2.5 font-mono text-xs leading-relaxed text-[var(--color-foreground)] shadow-xs transition-colors hover:border-[var(--color-primary)]/40 focus:border-[var(--color-primary)] focus:outline-none focus:ring-4 focus:ring-[var(--color-primary)]/15"
        />

        {/* New accounts' greeting: a sentence read to callers word for word.
            Empty ⇒ « Automatique » (lib/neutral-seed.ts). */}
        <div className="mt-5">
          <p className="text-xs font-medium uppercase tracking-wider text-[var(--color-primary)]">
            2b · Phrase d&apos;accueil des nouveaux tenants
          </p>
          <p className="mb-3 mt-1 text-xs leading-relaxed text-[var(--color-muted-foreground)]">
            La phrase <strong>lue mot pour mot</strong> à chaque appelant,
            enregistrée à l&apos;inscription dans « Première phrase » (plan{" "}
            <strong>{PLANS.find((p) => p.key === activePlan)?.name}</strong>).
            Écris ce que l&apos;agent doit dire, pas une consigne. Vide :
            l&apos;accueil automatique, avec le nom de l&apos;entreprise et la
            mention d&apos;IA. N&apos;affecte pas les comptes existants.
          </p>
          <textarea
            value={greetingByPlan[activePlan] ?? ""}
            onChange={(e) => {
              setGreetingByPlan((prev) => ({
                ...prev,
                [activePlan]: e.target.value,
              }));
              setDirty(true);
            }}
            rows={5}
            aria-describedby={looksLikeInstruction(greetingByPlan[activePlan] ?? "") ? "greeting-2b-warning" : undefined}
            placeholder={PLACEHOLDER_GREETING}
            className="w-full rounded-xl border border-[var(--color-border)] bg-white px-3 py-2.5 font-mono text-xs leading-relaxed text-[var(--color-foreground)] shadow-xs transition-colors hover:border-[var(--color-primary)]/40 focus:border-[var(--color-primary)] focus:outline-none focus:ring-4 focus:ring-[var(--color-primary)]/15"
          />
          {/* A warning only: it still saves. */}
          <p id="greeting-2b-warning" role="status" className="mt-2 text-xs leading-relaxed text-[#92400e]">
            {looksLikeInstruction(greetingByPlan[activePlan] ?? "")
              ? "Ce texte ressemble à une consigne. Les appelants l'entendront tel quel : écris plutôt la phrase à dire, par exemple « Bonjour, comment puis-je vous aider ? »."
              : ""}
          </p>
        </div>
      </div>

      {/* WhatsApp summary system prompt — per plan, applied at runtime when
          generating the post-call recap that becomes {{1}} in the Twilio
          template. Vide = fallback DEFAULT_SUMMARY_PROMPT côté serveur. */}
      <div
        className="rounded-3xl border border-[var(--color-border)] bg-white p-6 shadow-sm sm:p-8"
        hidden={!showSummary}
      >
        <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="text-xs font-medium uppercase tracking-wider text-[var(--color-primary)]">
              3 · Template du résumé WhatsApp post-appel
            </p>
            <h3 className="mt-1 font-display text-base text-[var(--color-foreground)]">
              System prompt résumé · par plan
            </h3>
          </div>
          <span className="whitespace-nowrap rounded-full bg-emerald-50 px-2.5 py-1 text-[11px] font-medium text-emerald-700 ring-1 ring-inset ring-emerald-200">
            Live · prochain appel
          </span>
        </div>
        <p className="mb-3 text-xs leading-relaxed text-[var(--color-muted-foreground)]">
          Pilote le ton et le format du résumé OpenAI envoyé en WhatsApp
          après chaque appel. Le résumé devient la variable{" "}
          <code className="rounded bg-[var(--color-muted)] px-1 py-0.5 font-mono text-[10px]">
            {"{{1}}"}
          </code>{" "}
          dans le template Meta-approved. Doit demander un JSON
          {" "}<code className="rounded bg-[var(--color-muted)] px-1 py-0.5 font-mono text-[10px]">
            {`{summary, for_client, for_owner}`}
          </code>{" "}— sinon l&apos;envoi échoue. Sauvegarde → s&apos;applique
          immédiatement. Laisse vide → prompt par défaut hardcodé.
        </p>

        {/* Plan tabs (mirror du switcher pour cohérence) */}
        <div className="mb-3 inline-flex rounded-full border border-[var(--color-border)] bg-[var(--color-muted)]/40 p-1">
          {PLANS.map((p) => {
            const active = activePlan === p.key;
            const planDirty =
              summaryByPlan[p.key] !== initialSummaryPromptByPlan[p.key];
            return (
              <button
                type="button"
                key={p.key}
                onClick={() => setActivePlan(p.key)}
                className={`relative inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? "bg-white text-[var(--color-foreground)] shadow-sm ring-1 ring-[var(--color-border)]"
                    : "text-[var(--color-muted-foreground)] hover:text-[var(--color-foreground)]"
                }`}
              >
                {p.name}
                {planDirty && (
                  <span
                    aria-hidden
                    className="h-1.5 w-1.5 rounded-full bg-[var(--color-warning)]"
                  />
                )}
              </button>
            );
          })}
        </div>

        <textarea
          value={summaryByPlan[activePlan] ?? ""}
          onChange={(e) => {
            setSummaryByPlan((prev) => ({
              ...prev,
              [activePlan]: e.target.value,
            }));
            setDirty(true);
          }}
          rows={14}
          placeholder={PLACEHOLDER_SUMMARY}
          className="w-full rounded-xl border border-[var(--color-border)] bg-white px-3 py-2.5 font-mono text-xs leading-relaxed text-[var(--color-foreground)] shadow-xs transition-colors hover:border-[var(--color-primary)]/40 focus:border-[var(--color-primary)] focus:outline-none focus:ring-4 focus:ring-[var(--color-primary)]/15"
        />
      </div>

      <div className="sticky bottom-4 z-30">
        <div className="flex items-center justify-between gap-4 rounded-full border border-[var(--color-border)] bg-white/95 px-4 py-2 shadow-lg backdrop-blur">
          <div className="text-xs">
            {error ? (
              <span className="font-medium text-[var(--color-destructive)]">
                {error}
              </span>
            ) : dirty ? (
              <span className="text-[var(--color-warning)]">
                Modifications non sauvegardées
              </span>
            ) : savedAt ? (
              <span className="text-[var(--color-success)]">
                Sauvegardé à {savedAt}
              </span>
            ) : (
              <span className="text-[var(--color-muted-foreground)]">
                À jour
              </span>
            )}
          </div>
          <button
            type="submit"
            disabled={isPending || !dirty}
            className="inline-flex items-center gap-2 rounded-full bg-gradient-to-br from-[var(--color-primary)] to-[#be185d] px-4 py-2 text-sm font-medium text-white shadow-md disabled:cursor-not-allowed disabled:opacity-50"
          >
            {isPending ? "Sauvegarde…" : "Sauvegarder"}
          </button>
        </div>
      </div>
    </form>
  );
}
