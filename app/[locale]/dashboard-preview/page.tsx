import { ConfigForm, DEFAULT_BUSINESS } from "../dashboard/config-form";
import { PaletteSwitcher } from "./palette-switcher";
import type { ServedVoice } from "@/components/bricks/voice/voice-ui";
import { DEFAULT_VOICE } from "@/lib/voice/contract";
import { voiceForViewer } from "@/lib/voice/store";
import { browserVoice } from "@/lib/voice/voice-slugs";
import { requireAdminOr404 } from "@/lib/auth/require-admin-page";

/**
 * Route de prévisualisation visuelle du redesign /dashboard config, avec des
 * données mockées. À supprimer une fois le redesign validé (pas listée dans la nav).
 *
 * Admins only: the layout gates the segment, and this page gates again first
 * because layouts and pages render in parallel (and layouts don't re-run on
 * client navigation), so no mock is built for anyone else.
 */
export default async function DashboardPreviewPage(props: {
  params: Promise<{ locale: string }>;
}) {
  await requireAdminOr404();
  const { locale } = await props.params;

  const dateLocale =
    locale === "he" ? "he-IL" : locale === "en" ? "en-US" : "fr-FR";
  const lastUpdated = new Date().toLocaleString(dateLocale, {
    dateStyle: "long",
    timeStyle: "short",
  });

  const mockInstructions = `Tu es Sarah, la secrétaire IA du salon du centre-ville.

# Identité
- Salon haut de gamme situé en centre-ville
- Horaires : 9h-19h du dimanche au jeudi, fermé vendredi-samedi
- Spécialités : coloration, mèches, balayage, soins kératine

# Prestations principales
- Coupe femme : 60min, 180₪
- Coloration : 90min, 280₪
- Mèches/balayage : 120min, 350₪
- Brushing : 30min, 80₪

# Style de réponse
- Ton chaleureux, professionnel, jamais familier
- Réponses courtes (1-2 phrases max)
- Tutoiement uniquement si la cliente tutoie en premier
- Si une question hors sujet → rediriger vers la prise de RDV`;

  return (
    <main className="mx-auto w-full max-w-6xl px-4 pb-20 pt-6 sm:px-6 sm:pt-8">
      <div className="mb-4 rounded-2xl border border-[var(--color-warning)]/40 bg-[var(--color-warning)]/10 px-4 py-2.5 text-xs text-[var(--color-warning-strong)]">
        <strong>Preview mode</strong> — données mockées, pas d’authentification.
        Visite <code className="rounded bg-white/60 px-1 font-mono">/dashboard</code>
        {" "}une fois loggé pour la vraie page.
      </div>

      <PaletteSwitcher />

      <ConfigForm
        initial={{
          // Mock tenant view: default voice, supplier fields removed.
          voiceConfig: browserVoice(voiceForViewer(DEFAULT_VOICE, false)) as ServedVoice,
          instructions: mockInstructions,
          greetingInstructions:
            "Bonjour, c'est Sarah du salon du centre-ville. Comment puis-je vous aider ?",
          maxResponseTokens: 220,
          ownerWhatsapp: "+972500000000",
          transferNumber: "+972500000000",
          primaryLanguage: locale,
          reminderEnabled: false,
          ownerDigestEnabled: true,
          inheritAdminGlobals: true,
          personality: {},
          agentName: "Sarah",
          aiDisclosureEnabled: true,
          aiDisclosureText: "",
          business: DEFAULT_BUSINESS,
        }}
        // Public page: render exactly what a tenant sees. Admin-only controls
        // (model ids, engine picker, ADMIN badges) must never appear here.
        isAdmin={false}
        adminInheritablePreview="═══ Directive admin pour le plan Pro ═══\n\nL'agent doit toujours confirmer le créneau exact avant de raccrocher.\nNe jamais promettre une plage horaire sans avoir vérifié la dispo réelle.\n\n═══ Heure parlée ═══\n\nQuand tu prononces une heure, dis « quatorze heures trente » et pas « 14h30 »."
        planLabel="Pro"
        primaryPhone="+33 1 00 00 00 00"
        lastUpdatedLabel={lastUpdated}
      />
    </main>
  );
}
