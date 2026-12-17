// V11: the ONE content file of the vox legal pages (footer: mentions légales,
// confidentialité, conditions).
//
// The FR text is tamaraVP's draft of 07/12 (aitamara-specs
// 2026-12-07-vox-legal-drafts-fr.md), VERBATIM: never strengthen, weaken or
// reword a claim here without a new draft. The EN text is its faithful
// translation (same structure, same claims), for the VP's review.
//
// The draft's variable fields (publisher, status, director, law, date) are
// Jonathan's facts and come ONLY from lib/vox-legal-config.ts. THE RULE: while any field a page
// needs (VOX_LEGAL_FIELDS) is unset, that page's entry is `null` and the page
// shows only the placeholder ("Texte en cours de rédaction." / "Text being
// drafted."), none of its text. A page whose fields are all set shows the
// full text, with no bracket left (a text that would still carry a "[" or "]"
// is refused too). `npm run gate:vox` FAILS while any entry is the placeholder
// (scripts/gates/vox-launch-gates.ts, the launch gate).
//
// Plain text only (no HTML, no Markdown: the page renders it as text). The one
// link: « Nous écrire » / "Write to us" in a section marked `contact`, linked
// by the page to the live support contact (lib/support-contact.ts), plain text
// while no contact is set.
// It lives outside components/vox and messages/vox on purpose: legal text
// carries figures (company numbers, dates) that the vox copy gates (contract
// limits only) would rightly refuse there.
//
// The terms' prices and trial limits are NEVER typed here: they come from the
// vox price source /tarifs reads (components/vox/pricing.ts VoxPricing,
// formatted by formatVoxMoney), handed to the templates by the terms page.
// No source (the read failed, or no pricing passed) → § 4 says /tarifs' own
// "prices unavailable" sentence (Vox.pricing.unavailable), never a figure.
import { formatVoxMoney, type VoxPricing } from "../components/vox/pricing";
import { TRIAL_COPY_VALUES } from "../lib/trial-copy";
import { VOX_LEGAL_CONFIG, type VoxLegalConfig, type VoxPublisherStatus } from "../lib/vox-legal-config";
import receptionEn from "../messages/en.json";
import receptionFr from "../messages/fr.json";
import en from "../messages/vox/en.json";
import fr from "../messages/vox/fr.json";

export const VOX_LEGAL_PAGES = ["legal", "privacy", "terms"] as const;
export type VoxLegalPage = (typeof VOX_LEGAL_PAGES)[number];

/** A list item: an emphasised lead, then its text (the separator included). */
export type VoxLegalItem = { lead: string; text: string };

export type VoxLegalSection = {
  heading?: string;
  paragraphs: readonly string[];
  items?: readonly VoxLegalItem[];
  /**
   * The section names the « Nous écrire » link (VOX_LEGAL_CONTACT_LABEL): the
   * page links that label to the WhatsApp support ("whatsapp": the sentence
   * says WhatsApp) or to WhatsApp, else the e-mail ("any").
   */
  contact?: "whatsapp" | "any";
};

export type VoxLegalText = { sections: readonly VoxLegalSection[] };

/** The quoted label the page turns into the support link, per locale: the quotes stay text, the words are the link. */
export const VOX_LEGAL_CONTACT_LABEL = {
  fr: { open: "« ", words: "Nous écrire", close: " »" },
  en: { open: '"', words: "Write to us", close: '"' },
} as const;

export type VoxLegalContent = Record<VoxLegalPage, Record<"fr" | "en", VoxLegalText | null>>;

type Locale = "fr" | "en";
export type VoxLegalField = keyof VoxLegalConfig;

export type VoxLegalFields = Record<VoxLegalPage, Record<VoxPublisherStatus, readonly VoxLegalField[]>>;

/**
 * The config fields each page needs, per publisher status: one unset → that
 * page is the placeholder. "registered" adds the form, number and address.
 * An unset status counts as "in_formation", whose lists require the status.
 */
export const VOX_LEGAL_FIELDS: VoxLegalFields = {
  legal: {
    in_formation: ["publisherName", "publisherStatus"],
    registered: ["publisherName", "publisherStatus", "legalForm", "registrationNumber", "address"],
  },
  privacy: {
    in_formation: ["publisherName", "publisherStatus", "privacyLastUpdated"],
    registered: ["publisherName", "publisherStatus", "privacyLastUpdated"],
  },
  terms: {
    in_formation: ["lastUpdated", "governingLaw"],
    registered: ["lastUpdated", "governingLaw"],
  },
};

/** The fields a page needs under a config's status. */
export function voxLegalFieldsFor(config: VoxLegalConfig, page: VoxLegalPage, fields: VoxLegalFields = VOX_LEGAL_FIELDS): readonly VoxLegalField[] {
  return fields[page][config.publisherStatus === "registered" ? "registered" : "in_formation"];
}

/** The resolved values a text is written with (every one set, no bracket). */
export type VoxLegalFacts = Facts;
type Facts = {
  publisherName: string;
  publisherStatus: VoxPublisherStatus;
  legalForm: string;
  registrationNumber: string;
  address: string;
  governingLaw: string;
  lastUpdated: string;
  privacyLastUpdated: string;
};

const usable = (v: string | null | undefined): v is string => typeof v === "string" && v.trim() !== "" && !/[[\]]/.test(v);

/** "2026-12-10" → "10 décembre 2026" / "10 December 2026"; null when not a real YYYY-MM-DD date. */
export function voxLegalDate(iso: string | null, locale: Locale): string | null {
  if (!usable(iso) || !/^\d{4}-\d{2}-\d{2}$/.test(iso.trim())) return null;
  const d = new Date(`${iso.trim()}T00:00:00Z`);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== iso.trim()) return null;
  return new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(d);
}

/** One field's value in a locale, or null when unset (null, blank, malformed or carrying a bracket). */
function fieldValue(config: VoxLegalConfig, field: VoxLegalField, locale: Locale): string | null {
  if (field === "lastUpdated" || field === "privacyLastUpdated") return voxLegalDate(config[field], locale);
  if (field === "publisherStatus") return config.publisherStatus === "in_formation" || config.publisherStatus === "registered" ? config.publisherStatus : null;
  if (field === "governingLaw") {
    const v = config.governingLaw?.[locale];
    return usable(v) ? v.trim() : null;
  }
  const v = config[field];
  return usable(v) ? v.trim() : null;
}

// ── The texts ───────────────────────────────────────────────────────────────

/**
 * The publisher statement (approved wording, 10/12): the SAME sentence as
 * aitamara.com's footer and legal notice, read from the reception messages
 * (Footer.publisher), the one place it is written. It replaces the former
 * incorporation sentence and the publication-director section of the legal
 * notice.
 */
const PUBLISHER: Record<Locale, string> = { fr: receptionFr.Footer.publisher, en: receptionEn.Footer.publisher };

/**
 * The privacy page's data-controller sentence (approved wording, 10/12): the
 * reception messages' LegalNotice.controller, the only place the name is
 * written besides Footer.publisher. It replaced the former incorporation
 * wording as its subject; the rest of the paragraph is unchanged.
 */
const CONTROLLER: Record<Locale, string> = { fr: receptionFr.LegalNotice.controller, en: receptionEn.LegalNotice.controller };

const LEGAL: Record<Locale, (f: Facts) => VoxLegalText> = {
  fr: (f) => ({
    sections: [
      {
        heading: "Éditeur du site",
        paragraphs: [
          // VP 10/12: no registration number in the render. The rule is about TODAY:
          // a sole proprietor's number is a personal identifier. The day a company
          // is incorporated, its company number is ordinary public information a
          // legal notice normally shows: adding it back is a deliberate small PR
          // with Jonathan's word, not a config switch.
          f.publisherStatus === "registered"
            ? `Le site vox.aitamara.com (« Vox Tamara ») est édité par ${f.publisherName}, ${f.legalForm}, dont le siège est situé ${f.address}.`
            : PUBLISHER.fr,
        ],
      },
      {
        heading: "Contact",
        paragraphs: ["Vous pouvez nous écrire par WhatsApp depuis le lien « Nous écrire » présent sur le site."],
        contact: "whatsapp",
      },
      {
        heading: "Hébergement",
        paragraphs: ["Le site et sa base de données sont hébergés par Railway Corporation, sur des serveurs situés dans l'Union européenne (Pays-Bas)."],
      },
      {
        heading: "Propriété intellectuelle",
        paragraphs: [
          "Les textes, la marque « Vox Tamara », les éléments graphiques et le logiciel du site appartiennent à l'éditeur. Toute reproduction sans autorisation est interdite. Votre agent, son code et ses contenus restent les vôtres.",
        ],
      },
    ],
  }),
  en: (f) => ({
    sections: [
      {
        heading: "Publisher",
        paragraphs: [
          // VP 10/12: no registration number in the render. The rule is about TODAY:
          // a sole proprietor's number is a personal identifier. The day a company
          // is incorporated, its company number is ordinary public information a
          // legal notice normally shows: adding it back is a deliberate small PR
          // with Jonathan's word, not a config switch.
          f.publisherStatus === "registered"
            ? `The website vox.aitamara.com ("Vox Tamara") is published by ${f.publisherName}, ${f.legalForm}, whose registered office is located at ${f.address}.`
            : PUBLISHER.en,
        ],
      },
      {
        heading: "Contact",
        paragraphs: ["You can write to us on WhatsApp from the \"Write to us\" link on the website."],
        contact: "whatsapp",
      },
      {
        heading: "Hosting",
        paragraphs: ["The website and its database are hosted by Railway Corporation, on servers located in the European Union (the Netherlands)."],
      },
      {
        heading: "Intellectual property",
        paragraphs: [
          "The texts, the \"Vox Tamara\" brand, the graphic elements and the software of the website belong to the publisher. Any reproduction without permission is prohibited. Your agent, its code and its content remain yours.",
        ],
      },
    ],
  }),
};

const PRIVACY: Record<Locale, (f: Facts) => VoxLegalText> = {
  fr: (f) => ({
    sections: [
      { paragraphs: [`Dernière mise à jour : ${f.privacyLastUpdated}.`] },
      {
        heading: "Qui traite vos données",
        paragraphs: [
          f.publisherStatus === "registered"
            ? `${f.publisherName}, éditeur de Vox Tamara, est responsable des données décrites ici. Pour toute question ou demande : le lien « Nous écrire » du site.`
            : `${CONTROLLER.fr} Pour toute question ou demande : le lien « Nous écrire » du site.`,
        ],
        contact: "any",
      },
      {
        heading: "Ce que fait le service",
        paragraphs: [
          "Vox Tamara donne une voix et un numéro de téléphone à l'agent que vous exploitez déjà. Quand quelqu'un appelle ce numéro, le service écoute l'appelant, transmet sa question à votre agent, et dit la réponse à voix haute.",
        ],
      },
      {
        heading: "Les données que nous traitons",
        paragraphs: [],
        items: [
          {
            lead: "Votre compte",
            text: " : votre adresse e-mail, votre mot de passe sous forme chiffrée (ou votre identifiant Google si vous vous connectez avec Google), la langue et le fuseau horaire choisis.",
          },
          {
            lead: "Vos agents",
            text: " : leur nom, l'adresse HTTPS que vous nous donnez, la voix et les réglages choisis, le numéro de téléphone attribué, le résultat des tests.",
          },
          {
            lead: "Les appels",
            text: " : le numéro de l'appelant, la date, la durée, la transcription de la conversation et son résumé, les temps de réponse mesurés. Nous ne gardons pas d'enregistrement audio des appels. Ces données sont gardées tant que votre compte existe. Un récapitulatif peut vous être envoyé (WhatsApp, e-mail) et une ligne ajoutée à votre Google Sheet si vous l'avez connecté. Après un rendez-vous pris pendant l'appel, une confirmation peut être envoyée à l'appelant par WhatsApp.",
          },
          {
            lead: "L'usage",
            text: " : les minutes consommées, et les événements techniques nécessaires au fonctionnement et à la sécurité : les horaires et durées des appels, leur coût, une empreinte du numéro de l'appelant et ses quatre derniers chiffres, les connexions et les erreurs.",
          },
        ],
      },
      {
        heading: "Pourquoi",
        paragraphs: [
          "Pour fournir le service que vous avez demandé (exécution du contrat) ; pour le sécuriser et empêcher les abus, par exemple limiter les tentatives de connexion (intérêt légitime) ; pour respecter nos obligations légales. Nous n'utilisons pas vos données ni celles de vos appelants pour de la publicité, et nous ne les vendons pas.",
        ],
      },
      {
        heading: "Les appelants de vos agents",
        paragraphs: [
          "Vous décidez de ce que fait votre agent et de ce qu'il dit. Pour les données de vos appelants, vous êtes responsable du traitement et nous agissons pour votre compte. Il vous appartient d'informer vos appelants, notamment qu'ils parlent à un agent automatisé et que la conversation est transcrite.",
        ],
      },
      {
        heading: "Qui reçoit les données",
        paragraphs: [
          "Les prestataires nécessaires au service, chacun pour sa part : l'hébergeur ; l'opérateur téléphonique qui achemine les appels ; le service qui transporte l'audio en temps réel ; le fournisseur du modèle vocal qui comprend l'appelant et dit la réponse ; le service d'envoi d'e-mails. À ce jour : Railway (hébergement du site, du moteur d'appels et de la base de données, aux Pays-Bas) ; Twilio (numéros, acheminement téléphonique et messages WhatsApp) ; LiveKit (transport de l'audio en temps réel) ; OpenAI, xAI ou Google selon le moteur vocal choisi (l'audio de l'appel pendant qu'il a lieu) ; OpenAI pour rédiger le résumé de chaque appel à partir de sa transcription, quel que soit le moteur ; Resend (e-mails) ; Google (votre Google Sheet, si vous l'avez connecté) ; Cloudflare (protection et acheminement du site). À chaque tour de parole, votre propre agent reçoit, à l'adresse que vous nous avez donnée, la question de l'appelant, ce que l'appelant a dit et les derniers échanges de la conversation. Certains de ces prestataires peuvent traiter des données hors de l'Union européenne ; dans ce cas le transfert est encadré par les garanties prévues par la réglementation.",
        ],
      },
      {
        heading: "Combien de temps",
        paragraphs: [
          "Les données de votre compte et de vos appels sont conservées tant que votre compte existe ; il n'y a pas d'effacement automatique avant cela. Quand vous supprimez votre compte, vos agents, leurs numéros, vos appels, leurs transcriptions et leurs résumés sont supprimés. Après la suppression du compte, subsistent : une empreinte de votre adresse e-mail, qui ne permet pas de la relire, afin qu'un essai gratuit ne soit accordé qu'une fois par adresse ; le registre technique des numéros de téléphone attribués puis rendus. Subsistent également les enregistrements de vos paiements et de vos numéros (montants, dates, références de transaction, formule et période, identifiants de commande et de numéro). Ils ne contiennent ni votre nom, ni votre adresse e-mail, ni votre adresse postale, ni votre carte bancaire. Des événements techniques subsistent aussi ; ils peuvent encore contenir le numéro de la ligne, une empreinte du numéro de l'appelant et ses quatre derniers chiffres et, pour un rendez-vous ou une commande, le nom saisi.",
        ],
      },
      {
        heading: "Cookies",
        paragraphs: [
          "Le site utilise un cookie de session, indispensable pour rester connecté, et un cookie qui retient votre langue, ainsi que des cookies techniques de courte durée pendant la connexion. Il n'utilise ni cookie publicitaire ni outil de mesure d'audience tiers.",
        ],
      },
      {
        heading: "Vos droits",
        paragraphs: [
          "Vous pouvez demander l'accès à vos données, leur rectification, leur effacement, la limitation ou l'opposition à leur traitement, et leur portabilité. Vous pouvez supprimer votre compte vous-même depuis « Paramètres ». Pour toute autre demande, écrivez-nous par le lien « Nous écrire ». Vous pouvez aussi saisir l'autorité de protection des données de votre pays.",
        ],
        contact: "any",
      },
      {
        heading: "Sécurité",
        paragraphs: [
          "Les échanges sont chiffrés (HTTPS). Chaque requête envoyée à votre agent est signée, pour que vous puissiez vérifier qu'elle vient de nous. Les mots de passe ne sont pas stockés en clair : ils sont hachés. Les secrets de vos agents sont chiffrés au repos.",
        ],
      },
    ],
  }),
  en: (f) => ({
    sections: [
      { paragraphs: [`Last updated: ${f.privacyLastUpdated}.`] },
      {
        heading: "Who processes your data",
        paragraphs: [
          f.publisherStatus === "registered"
            ? `${f.publisherName}, publisher of Vox Tamara, is responsible for the data described here. For any question or request: the "Write to us" link on the website.`
            : `${CONTROLLER.en} For any question or request: the "Write to us" link on the website.`,
        ],
        contact: "any",
      },
      {
        heading: "What the service does",
        paragraphs: [
          "Vox Tamara gives a voice and a phone number to the agent you already run. When someone calls that number, the service listens to the caller, passes their question on to your agent, and says the answer out loud.",
        ],
      },
      {
        heading: "The data we process",
        paragraphs: [],
        items: [
          {
            lead: "Your account",
            text: ": your e-mail address, your password in encrypted form (or your Google identifier if you sign in with Google), the language and time zone you chose.",
          },
          {
            lead: "Your agents",
            text: ": their name, the HTTPS address you give us, the voice and settings you chose, the phone number assigned, the test results.",
          },
          {
            lead: "Calls",
            text: ": the caller's number, the date, the duration, the transcript of the conversation and its summary, the measured response times. We do not keep audio recordings of calls. This data is kept for as long as your account exists. A recap may be sent to you (WhatsApp, e-mail) and a row added to your Google Sheet if you connected one. After an appointment booked during the call, a confirmation may be sent to the caller on WhatsApp.",
          },
          {
            lead: "Usage",
            text: ": the minutes used, and the technical events needed for operation and security: the times and durations of calls, their cost, a fingerprint of the caller's number and its last four digits, sign-ins and errors.",
          },
        ],
      },
      {
        heading: "Why",
        paragraphs: [
          "To provide the service you asked for (performance of the contract); to secure it and prevent abuse, for example by limiting sign-in attempts (legitimate interest); to comply with our legal obligations. We do not use your data or your callers' data for advertising, and we do not sell it.",
        ],
      },
      {
        heading: "Your agents' callers",
        paragraphs: [
          "You decide what your agent does and what it says. For your callers' data, you are the controller and we act on your behalf. It is up to you to inform your callers, in particular that they are speaking to an automated agent and that the conversation is transcribed.",
        ],
      },
      {
        heading: "Who receives the data",
        paragraphs: [
          "The providers the service needs, each for its own part: the host; the telephone operator that routes the calls; the service that carries the audio in real time; the provider of the voice model that understands the caller and says the answer; the e-mail sending service. As of today: Railway (hosting of the website, the call engine and the database, in the Netherlands); Twilio (numbers, telephone routing and WhatsApp messages); LiveKit (real-time audio transport); OpenAI, xAI or Google depending on the voice engine chosen (the call's audio while it takes place); OpenAI to write the summary of each call from its transcript, whatever the engine; Resend (e-mails); Google (your Google Sheet, if you connected one); Cloudflare (protection and routing of the website). At each turn of the conversation, your own agent receives, at the address you gave us, the caller's question, what the caller said and the last turns of the conversation. Some of these providers may process data outside the European Union; in that case the transfer is governed by the safeguards provided for by the regulations.",
        ],
      },
      {
        heading: "How long",
        paragraphs: [
          "Your account data and your call data are kept for as long as your account exists; there is no automatic deletion before then. When you delete your account, your agents, their numbers, your calls, their transcripts and their summaries are deleted. After the account is deleted, these remain: a fingerprint of your e-mail address, which cannot be read back, so that a free trial is granted once per address; the technical register of the phone numbers assigned and then released. Your payment and number records also remain (amounts, dates, transaction references, plan and period, order and number identifiers). They contain no name, e-mail address, postal address or bank card. Technical events also remain; they may still contain the line's number, a fingerprint of the caller's number and its last four digits and, for an appointment or an order, the name entered.",
        ],
      },
      {
        heading: "Cookies",
        paragraphs: [
          "The website uses a session cookie, essential to stay signed in, and a cookie that remembers your language, as well as short-lived technical cookies during sign-in. It uses neither advertising cookies nor any third-party audience measurement tool.",
        ],
      },
      {
        heading: "Your rights",
        paragraphs: [
          "You can request access to your data, its rectification, its erasure, the restriction of or objection to its processing, and its portability. You can delete your account yourself from \"Settings\". For any other request, write to us through the \"Write to us\" link. You can also lodge a complaint with the data protection authority of your country.",
        ],
        contact: "any",
      },
      {
        heading: "Security",
        paragraphs: [
          "Exchanges are encrypted (HTTPS). Every request sent to your agent is signed, so that you can check that it comes from us. Passwords are not stored in plain text: they are hashed. Your agents' secrets are encrypted at rest.",
        ],
      },
    ],
  }),
};

/** /tarifs' sentence when the price source cannot be read (Vox.pricing.unavailable). */
const PRICES_UNAVAILABLE: Record<Locale, string> = { fr: fr.Vox.pricing.unavailable, en: en.Vox.pricing.unavailable };

/** The trial's limits: the price source's (VoxPricing.trial, as /tarifs), else the sign-up trial itself (lib/trial.ts via lib/trial-copy.ts). */
const trialOf = (pricing: VoxPricing | null) => pricing?.trial ?? TRIAL_COPY_VALUES;

const TERMS: Record<Locale, VoxLegalTemplate> = {
  fr: (f, pricing) => ({
    sections: [
      { paragraphs: [`Dernière mise à jour : ${f.lastUpdated}.`] },
      {
        heading: "1. Objet",
        paragraphs: [
          "Vox Tamara (« le service ») donne une voix et un numéro de téléphone à un agent logiciel que vous exploitez déjà. Ces conditions s'appliquent dès que vous créez un compte.",
        ],
      },
      {
        heading: "2. Votre compte",
        paragraphs: [
          "Vous créez un compte avec une adresse e-mail que vous contrôlez. Vous êtes responsable de ce qui est fait depuis votre compte et de la confidentialité de vos identifiants. Le service s'adresse à des professionnels.",
        ],
      },
      {
        heading: "3. L'essai gratuit",
        paragraphs: [
          `Un essai de ${trialOf(pricing).days} jours ou de ${trialOf(pricing).minutes} minutes d'appel, au premier des deux atteint, avec un agent et son numéro, sans carte bancaire. Un seul essai par adresse e-mail. À la fin de l'essai, le compte est mis en pause et le numéro de l'agent est libéré.`,
        ],
      },
      {
        heading: "4. Le prix",
        paragraphs: [
          `${
            pricing
              ? `${formatVoxMoney(pricing.base, "fr")} par mois pour le premier agent et son numéro ; ${formatVoxMoney(pricing.extra, "fr")} par mois pour chaque agent supplémentaire, numéro compris.`
              : PRICES_UNAVAILABLE.fr
          } Les minutes incluses sont partagées entre vos agents. Le paiement en ligne n'est pas encore ouvert : aucune somme n'est prélevée tant qu'il ne l'est pas, et vous en serez informé avant tout prélèvement.`,
        ],
      },
      {
        heading: "5. Votre agent",
        paragraphs: [
          "Vous restez seul responsable de votre agent : de son fonctionnement, de ses réponses et de leur exactitude, de sa disponibilité et de son délai de réponse. Le service lui transmet les questions des appelants et dit ses réponses ; quand vous choisissez que Tamara mène la conversation, elle interroge votre agent quand il le faut. Si votre agent ne répond pas dans le délai indiqué sur le site, le service le dit à l'appelant.",
        ],
      },
      {
        heading: "6. Ce qui est interdit",
        paragraphs: [
          "Utiliser le service pour des appels illicites, trompeurs ou malveillants ; pour harceler ; pour se faire passer pour un tiers ; pour des numéros d'urgence ou des situations où une panne mettrait une personne en danger ; pour contourner les limites du service ou de l'essai. Vous vous engagez à respecter les règles applicables à vos appels et à informer vos appelants qu'ils parlent à un agent automatisé.",
        ],
      },
      {
        heading: "7. Les numéros de téléphone",
        paragraphs: [
          "Le numéro attribué à un agent reste lié à votre compte tant que celui-ci est actif. Il est libéré quand vous supprimez l'agent ou le compte, ou à la fin d'un essai non suivi d'un abonnement, et peut alors être réattribué. Il n'est pas portable à ce stade.",
        ],
      },
      {
        heading: "8. Disponibilité",
        paragraphs: [
          "Nous faisons de notre mieux pour que le service soit disponible, sans pouvoir le garantir sans interruption : il dépend d'opérateurs téléphoniques et de fournisseurs de modèles vocaux. Si un fournisseur est indisponible, le service bascule sur un autre quand c'est possible ; à défaut, l'appelant entend un message d'indisponibilité.",
        ],
      },
      {
        heading: "9. Responsabilité",
        paragraphs: [
          "Le service est fourni en l'état. Dans les limites permises par la loi, notre responsabilité est limitée aux sommes que vous nous avez versées au cours des douze derniers mois. Nous ne sommes pas responsables du contenu des réponses de votre agent ni des décisions prises sur leur base.",
        ],
      },
      {
        heading: "10. Fin du compte",
        paragraphs: [
          "Vous pouvez supprimer votre compte à tout moment depuis « Paramètres » ; la suppression est définitive. Nous pouvons suspendre ou fermer un compte qui enfreint ces conditions, après vous en avoir informé sauf urgence.",
        ],
      },
      {
        heading: "11. Modifications",
        paragraphs: [
          "Nous pouvons faire évoluer le service et ces conditions. En cas de changement important, nous vous en informons par e-mail avant son entrée en vigueur.",
        ],
      },
      {
        heading: "12. Droit applicable",
        paragraphs: [
          `Ces conditions sont soumises ${f.governingLaw}, et les litiges relèvent des tribunaux français compétents, sous réserve des règles impératives qui vous protègent.`,
        ],
      },
    ],
  }),
  en: (f, pricing) => ({
    sections: [
      { paragraphs: [`Last updated: ${f.lastUpdated}.`] },
      {
        heading: "1. Purpose",
        paragraphs: [
          "Vox Tamara (\"the service\") gives a voice and a phone number to a software agent you already run. These terms apply as soon as you create an account.",
        ],
      },
      {
        heading: "2. Your account",
        paragraphs: [
          "You create an account with an e-mail address you control. You are responsible for what is done from your account and for the confidentiality of your credentials. The service is intended for professionals.",
        ],
      },
      {
        heading: "3. The free trial",
        paragraphs: [
          `A trial of ${trialOf(pricing).days} days or ${trialOf(pricing).minutes} call minutes, whichever is reached first, with one agent and its number, with no bank card. Only one trial per e-mail address. At the end of the trial, the account is paused and the agent's number is released.`,
        ],
      },
      {
        heading: "4. The price",
        paragraphs: [
          `${
            pricing
              ? `${formatVoxMoney(pricing.base, "en")} per month for the first agent and its number; ${formatVoxMoney(pricing.extra, "en")} per month for each additional agent, number included.`
              : PRICES_UNAVAILABLE.en
          } The included minutes are shared between your agents. Online payment is not open yet: no amount is charged until it is, and you will be informed before any charge.`,
        ],
      },
      {
        heading: "5. Your agent",
        paragraphs: [
          "You remain solely responsible for your agent: for how it works, for its answers and their accuracy, for its availability and its response time. The service passes the callers' questions on to it and says its answers; when you choose for Tamara to lead the conversation, she asks your agent when needed. If your agent does not answer within the time stated on the website, the service tells the caller so.",
        ],
      },
      {
        heading: "6. What is prohibited",
        paragraphs: [
          "Using the service for unlawful, deceptive or malicious calls; to harass; to impersonate a third party; for emergency numbers or for situations where an outage would put a person in danger; to get around the limits of the service or of the trial. You undertake to comply with the rules that apply to your calls and to inform your callers that they are speaking to an automated agent.",
        ],
      },
      {
        heading: "7. Phone numbers",
        paragraphs: [
          "The number assigned to an agent stays linked to your account for as long as the account is active. It is released when you delete the agent or the account, or at the end of a trial not followed by a subscription, and may then be reassigned. It cannot be ported at this stage.",
        ],
      },
      {
        heading: "8. Availability",
        paragraphs: [
          "We do our best to keep the service available, without being able to guarantee it without interruption: it depends on telephone operators and voice model providers. If a provider is unavailable, the service switches to another one when possible; failing that, the caller hears an unavailability message.",
        ],
      },
      {
        heading: "9. Liability",
        paragraphs: [
          "The service is provided as is. To the extent permitted by law, our liability is limited to the amounts you have paid us over the last twelve months. We are not responsible for the content of your agent's answers or for decisions made on the basis of them.",
        ],
      },
      {
        heading: "10. End of the account",
        paragraphs: [
          "You can delete your account at any time from \"Settings\"; the deletion is permanent. We may suspend or close an account that breaches these terms, after informing you, except in an emergency.",
        ],
      },
      {
        heading: "11. Changes",
        paragraphs: [
          "We may change the service and these terms. In the event of a significant change, we inform you by e-mail before it takes effect.",
        ],
      },
      {
        heading: "12. Governing law",
        paragraphs: [
          `These terms are governed by ${f.governingLaw}, and disputes fall within the jurisdiction of the competent French courts, subject to the mandatory rules that protect you.`,
        ],
      },
    ],
  }),
};

/**
 * A page's text template, written with the resolved facts and the price
 * source in force (only the terms read it; null = unavailable).
 */
export type VoxLegalTemplate = (f: Facts, pricing: VoxPricing | null) => VoxLegalText;

/** A page's text template, per locale. */
export type VoxLegalTemplates = Record<VoxLegalPage, Record<Locale, VoxLegalTemplate>>;

export const VOX_LEGAL_TEXTS: VoxLegalTemplates = { legal: LEGAL, privacy: PRIVACY, terms: TERMS };

/** Every string a text shows (headings, paragraphs, list items). */
export function voxLegalStrings(text: VoxLegalText): string[] {
  return text.sections.flatMap((s) => [s.heading ?? "", ...s.paragraphs, ...(s.items ?? []).flatMap((i) => [i.lead, i.text])]);
}

/**
 * One page's text in one locale, or null (= the placeholder) while ANY field
 * the page needs is unset. Never a text with a bracket left in it.
 */
export function voxLegalPageText(
  config: VoxLegalConfig,
  page: VoxLegalPage,
  locale: Locale,
  texts: VoxLegalTemplates = VOX_LEGAL_TEXTS,
  fields: VoxLegalFields = VOX_LEGAL_FIELDS,
  /** The vox price source (components/vox/pricing.ts); null → the terms' § 4 says prices are unavailable. */
  pricing: VoxPricing | null = null,
): VoxLegalText | null {
  const facts: Record<string, string> = {};
  for (const field of voxLegalFieldsFor(config, page, fields)) {
    const v = fieldValue(config, field, locale);
    if (v === null) return null;
    facts[field] = v;
  }
  // A field the page does not declare reads as a bracket: caught just below.
  const text = texts[page][locale](new Proxy(facts, { get: (t, k: string) => t[k] ?? `[${k}]` }) as unknown as Facts, pricing);
  return voxLegalStrings(text).some((s) => /[[\]]/.test(s)) ? null : text;
}

/** The three pages, both locales, from a config (and the price source in force; none → prices unavailable). */
export function voxLegalContent(config: VoxLegalConfig, texts: VoxLegalTemplates = VOX_LEGAL_TEXTS, pricing: VoxPricing | null = null): VoxLegalContent {
  const out = {} as VoxLegalContent;
  for (const page of VOX_LEGAL_PAGES)
    out[page] = { fr: voxLegalPageText(config, page, "fr", texts, VOX_LEGAL_FIELDS, pricing), en: voxLegalPageText(config, page, "en", texts, VOX_LEGAL_FIELDS, pricing) };
  return out;
}

/**
 * The texts without a price source: the terms' § 4 says prices are
 * unavailable. The terms page renders voxLegalContent(…, pricing) per request
 * instead (legal-page.tsx), so an admin price edit shows on the next request.
 */
export const VOX_LEGAL: VoxLegalContent = voxLegalContent(VOX_LEGAL_CONFIG);
