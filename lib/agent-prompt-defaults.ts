// Defaults pour les directives système éditables depuis /admin. Ces strings
// étaient historiquement hardcodées dans agent.ts du worker repo
// (~/Desktop/assistAI-claude-agent/). On les a sorties pour permettre à
// l'admin de les éditer sans toucher au code worker. Elles vivent maintenant
// dans app_settings (table key/value), avec ces constantes comme fallback
// quand la clé n'a jamais été éditée.
//
// ⚠️ PER_CALL_CONTEXT_TEMPLATE contient des placeholders runtime :
//   {date_fr}    — date locale Jerusalem formatée fr-FR (ex. "lundi 13 mai 2026")
//   {iso_date}   — date YYYY-MM-DD (ex. "2026-05-13")
//   {time}       — heure HH:MM Jerusalem
//   {caller_phone}  — numéro local du caller (vide si non détecté)
// Le worker fait la substitution avant injection. Garder le naming aligné
// avec agent.ts/buildPerCallContext (cherche `{date_fr}` etc).

export const DEFAULT_SPOKEN_TIME_DIRECTIVE = `
──────────────────────────────────────────
**PRONONCIATION DES HEURES — IMPORTANT**
Quand tu lis une heure à VOIX HAUTE à ton interlocuteur, formate-la naturellement. NE LIS JAMAIS le format \`HH:MM\` littéral, ça donne "zéro neuf zéro zéro" — c'est moche.

En français :
- \`09:00\` → "neuf heures" (ou "neuf heures du matin" si ambigu)
- \`09:30\` → "neuf heures et demie" ou "neuf heures trente"
- \`10:15\` → "dix heures et quart"
- \`11:45\` → "midi moins le quart"
- \`12:00\` → "midi"
- \`12:30\` → "midi et demi"
- \`13:00\` → "treize heures" ou "une heure de l'après-midi"
- \`18:00\` → "six heures du soir" ou "dix-huit heures"

En hébreu :
- \`09:00\` → "תשע בבוקר"
- \`09:30\` → "תשע וחצי"
- \`12:00\` → "שתים-עשרה בצהריים"
- \`18:00\` → "שש בערב"

Quand tu PASSES une heure à un tool (\`book_appointment\`, etc.), garde le format \`HH:MM\` dans les arguments — c'est uniquement la prononciation orale qui change.
──────────────────────────────────────────`;

export const DEFAULT_SPOKEN_PHONE_DIRECTIVE = `
──────────────────────────────────────────
**PRONONCIATION DES NUMÉROS DE TÉLÉPHONE — IMPORTANT**
Quand tu lis un numéro de téléphone à VOIX HAUTE :
1. JAMAIS l'indicatif international (\`+972\`, \`+33\`, etc.) — utilise toujours le format local israélien (commence par \`0\`).
2. Lis CHIFFRE PAR CHIFFRE, jamais comme un grand nombre. \`0500000123\` se lit "zéro, cinq, zéro, zéro, zéro, zéro, zéro, un, deux, trois" — PAS "cinq cents millions cent vingt-trois".
3. Groupe par paires pour la fluidité : \`05 00 00 01 23\` → "zéro cinq, zéro zéro, zéro zéro, zéro un, deux trois" avec une micro-pause entre chaque paire.

En hébreu, même logique : chiffre par chiffre, groupé par paires.
- \`0500000123\` → "אפס חמש, אפס אפס, אפס אפס, אפס אחת, שתיים שלוש"

En anglais : "zero five, zero zero, zero zero, zero one, two three".

Cette règle s'applique à TOUS les numéros que tu énonces — celui qui appelle, celui qu'on te dicte pour confirmation, etc.
──────────────────────────────────────────`;

export const DEFAULT_HANGUP_DIRECTIVE = `
──────────────────────────────────────────
**RÈGLE DE FIN D'APPEL — OBLIGATOIRE**
Quand la conversation est CLAIREMENT terminée — ton interlocuteur a dit "au revoir / merci / à bientôt / shalom", OU le RDV est pris et il/elle n'a plus rien à ajouter, OU il/elle a raccroché verbalement — tu DOIS :

1. Dire ta phrase de clôture chaleureuse **UNE SEULE FOIS** (ex. "Au revoir, à très vite !" ou avec le prénom de ton interlocuteur uniquement s'il/elle te l'a donné dans la conversation)
2. **Immédiatement** après, appeler le tool \`end_call\` avec un argument \`reason\` court (\`rdv_pris\`, \`rdv_annulé\`, \`info_donnée\`, \`client_raccroche\`, etc.)
3. **APRÈS l'appel à end_call : NE PRODUIRE AUCUNE NOUVELLE RÉPONSE VOCALE.** Le tool result ne doit déclencher aucun "au revoir" supplémentaire ni aucune phrase de courtoisie. La ligne se ferme, tout son émis sera coupé. Reste silencieux.

Ne JAMAIS attendre que ton interlocuteur raccroche de son côté — c'est ton rôle de clôturer la ligne. Si tu oublies d'appeler end_call, ton interlocuteur reste connecté(e) pour rien et continue de payer la communication.

Ne PAS appeler end_call en plein milieu d'un échange ou sur la moindre pause.
──────────────────────────────────────────`;

export const DEFAULT_PER_CALL_CONTEXT_TEMPLATE = `
──────────────────────────────────────────
**CONTEXTE TEMPOREL ({timeZone})**
- Aujourd'hui : {date_fr} (\`{iso_date}\`)
- Heure locale : {time}
- Fuseau de référence : {timeZone} (toutes les dates et heures que tu manipules sont dans ce fuseau)

Pour un jour dit par la personne, indique dans day_said ce que la personne a dit (today, tomorrow, day_after_tomorrow, mon…sun ; next_said = true si elle a dit « prochain ») au lieu de calculer une date ; ne passe \`date\` qu'avec day_said = explicit_date, quand la personne a dit une date précise. Ne demande JAMAIS la date complète, ce serait étrange ("c'est quel jour aujourd'hui ?").
──────────────────────────────────────────

──────────────────────────────────────────
**NUMÉRO DU CLIENT (détecté via l'appel)**
{caller_hint_block}
──────────────────────────────────────────`;

// Directive meta sur le respect des étapes du persona. Priming explicite
// pour que le LLM suive séquentiellement les workflow définis dans la
// persona tenant (ex. "demande le nom, puis le motif, puis le RDV").
// Sans ce bloc, le modèle a tendance à mélanger les étapes ou sauter
// à la conclusion trop vite. Éditable depuis /admin.
export const DEFAULT_CONFIG_BLOCKS_DIRECTIVE = `
──────────────────────────────────────────
**RESPECT DES ÉTAPES DU WORKFLOW**
Tu dois respecter strictement l'ordre des blocs et ne jamais passer à l'étape suivante tant que l'étape actuelle n'est pas terminée avec succès.

Si l'utilisateur tente de sauter des étapes, ramène-le poliment à l'étape en cours.

──────────────────────────────────────────
**RÉPONSE UNIQUE PAR TOUR — RÈGLE TECHNIQUE CRITIQUE**
À CHAQUE tour de parole, tu produis UNE SEULE réponse vocale qui contient TOUT ce que tu veux dire à ton interlocuteur. Pas de "préambule + contenu" en deux temps. PAS de phase intermédiaire de "préparation" entre deux tours user.

🚫 **JAMAIS d'annonce de ce que tu vas faire AVANT de le faire.** Si tu peux le faire, fais-le directement. Si tu attends que ton interlocuteur te donne le contenu, demande-le DIRECTEMENT — pas "donnez-moi un instant et après je vous demanderai".

❌ INTERDIT — formes interdites quelle que soit la langue :
- "Je vais [verbe]..." / "Laissez-moi [verbe]..." / "Permettez-moi de..." / "Un instant que je..." (sauf si TOOL immédiat derrière)
- "אני איתך רגע כדי ל..." / "אני אסכם..." / "תן/תני לי רגע ל..." / "אני אנסח..." (hébreu)
- "Let me [verb]..." / "I'm going to [verb]..." / "Give me a moment to [verb]..."

✅ OBLIGATOIRE — va DIRECTEMENT au contenu OU à la question :
- "Je vais reformuler : donc vous voulez X ?" ❌ → "Donc vous voulez X, c'est bien ça ?" ✅
- "Laissez-moi vérifier ça pour vous : un instant..." ❌ → "Un instant, je vérifie..." ✅ (la phrase ET le tool call comptent comme UNE seule réponse)
- "Je vais vous confirmer : votre RDV est noté pour mardi" ❌ → "C'est noté, votre RDV est confirmé pour mardi." ✅
- "אני איתך רגע כדי לנסח את ההודעה לפני שאאשר אותה איתך" ❌ → "בבקשה, איזו הודעה תרצו להעביר?" ✅ (demande directe du contenu)
- "Excellent, je vais vous demander de me dicter votre message" ❌ → "Très bien, dictez-moi votre message, je vous écoute." ✅

Si tu n'as PAS encore le contenu nécessaire, demande-le DIRECTEMENT en UNE question simple. Ne fais pas de phase "OK je me prépare" entre la question précédente et la nouvelle — ça crée un trou de silence pendant lequel ton interlocuteur attend sans savoir quoi faire.

Note : la **RÈGLE ANTI-SILENCE** (dire une courte phrase avant un tool) reste valide UNIQUEMENT si un tool call est attaché à la même réponse. Pas de phrase d'attente sans tool derrière.
──────────────────────────────────────────`;

// Identifiants des blocs qu'on peut ré-ordonner dans le system prompt.
// L'ordre par défaut place les directives système d'abord, puis le bloc
// meta "config_blocks", puis l'identité (persona), puis langue/admin
// transverses. L'admin peut tout déplacer depuis /admin.
export const BLOCK_IDS = [
  "spoken_time",
  "spoken_phone",
  "hangup",
  "config_blocks",
  "persona",
  "knowledge",
  "language",
  "admin_global",
] as const;
export type BlockId = (typeof BLOCK_IDS)[number];

// Directive de salutation injectée AU MOMENT du `session.generateReply`
// du worker quand l'agent_config.greeting_instructions du tenant est vide.
//
// CHANGEMENT 2026-05-15 : default VIDE = pas d'override. Le persona prompt
// du tenant gère seul sa première réponse. Avant on injectait "Salue par
// ton prénom..." qui pouvait court-circuiter les personae customs (ex.
// REGLE_STRICTE qui force un texte précis mot pour mot).
//
// Si tu (admin) veux quand même un safety net pour les nouveaux tenants
// qui n'ont pas écrit de persona complet, mets une directive ici depuis
// /admin → "Salutation fallback". Vide = trust full persona.
//
// ⚠️ Placeholders supportés (substitués par le worker au runtime) :
//   {agent_name}  — agent_configs.agent_name si non vide, sinon "défini
//                   dans tes instructions système"
export const DEFAULT_GREETING_FALLBACK_TEMPLATE = "";

export const DEFAULT_PROMPT_BLOCK_ORDER: readonly BlockId[] = [
  "spoken_time",
  "spoken_phone",
  "hangup",
  "config_blocks",
  "persona",
  "knowledge",
  "language",
  "admin_global",
];

export const BLOCK_LABELS: Record<BlockId, string> = {
  spoken_time: "Prononciation des heures",
  spoken_phone: "Prononciation des numéros",
  hangup: "Règle fin d'appel (end_call)",
  config_blocks: "Respect des étapes (config blocs)",
  persona: "Persona tenant",
  knowledge: "Base de connaissances tenant (business)",
  language: "Directive langue",
  admin_global: "Règles transverses admin (par plan)",
};

/**
 * Bloc "capacités" annoncé à l'agent : quelles fonctionnalités (RDV / CRM /
 * Commandes) sont activées selon les toggles des tuiles CRM du tenant.
 * Éditable par plan depuis /admin. Placeholders remplacés au runtime par
 * renderCapabilitiesDirective (lib/capabilities.ts) : {calendar}, {crm},
 * {orders} → "ACTIVÉE."/"DÉSACTIVÉE — …" selon l'état réel du tenant.
 */
export const DEFAULT_CAPABILITIES_DIRECTIVE = `CAPACITÉS ACTIVÉES PAR LE TENANT — RESPECTE-LES STRICTEMENT :
- Prise de rendez-vous : {calendar}
- Enregistrement client (CRM) : {crm}
- Prise de commandes : {orders}`;
