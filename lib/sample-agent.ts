// The vox SAMPLE AGENT (task C): a scripted agent of a fictional business, so
// a new user can try the voice before having any server of their own. It
// speaks the CURRENT client-agent contract (question → { answer }) and has NO
// model behind it: keyword matching over fixed answers in fr / en / he, so it
// costs nothing, answers instantly and has nothing to abuse. The Realtime
// model does the talking; the sample only supplies facts.
//
// CLIENT-SAFE and PURE (no database, no network): the route is
// app/api/public/sample-agent/route.ts; the FE reads SAMPLE_AGENT_URL through
// components/vox/sample-agent.ts.
//
// The request signature (X-Tamara-Signature) is accepted and IGNORED: the
// sample cannot know a connector's secret without reading the database, and
// it reads nothing. It is not an example of how to verify a request.

/** Where the sample is served (the main site: vox.* goes through the relay). */
export const SAMPLE_AGENT_URL = "https://aitamara.com/api/public/sample-agent";

export const SAMPLE_AGENT_LANGUAGES = ["fr", "en", "he"] as const;
export type SampleAgentLanguage = (typeof SAMPLE_AGENT_LANGUAGES)[number];

/** The request body cap (the precedent for public bodies is 4 KB; a turn carries ≤ 6 history items). */
export const SAMPLE_AGENT_MAX_BODY_BYTES = 16 * 1024;

/** The per-IP limit. Every call's turns come from the voice worker's ONE egress IP, so it is generous. */
export const SAMPLE_AGENT_LIMIT = { bucket: "sample_agent_ip", windowMs: 60_000, perAccount: 120, global: 2000 } as const;

/**
 * The per-connector limit (#724): when OUR voice worker calls the sample
 * (x-tamara-sample-secret verified against SAMPLE_AGENT_SECRET), each connector gets its own count, so one
 * tenant's calls never starve another's behind the worker's shared IP. The
 * same numbers as the per-IP limit; its own bucket, so anonymous traffic
 * (bounded by the per-IP bucket's global ceiling) cannot exhaust it.
 */
export const SAMPLE_AGENT_CONNECTOR_LIMIT = { ...SAMPLE_AGENT_LIMIT, bucket: "sample_agent_connector" } as const;

/** The connector id the worker names, read ONLY when its sample secret verifies. */
export const SAMPLE_AGENT_CONNECTOR_HEADER = "x-tamara-connector-id";

/**
 * The sample's OWN secret header (SAMPLE_AGENT_SECRET, read only by the
 * route). Never the INTERNAL_SECRET: the worker sends this on the
 * client-agent path, so a leak must unlock nothing but this count.
 */
export const SAMPLE_AGENT_SECRET_HEADER = "x-tamara-sample-secret";

export type SampleTopic = "greeting" | "hours" | "prices" | "address" | "booking" | "unknown";

type Script = Record<SampleTopic, string>;

/**
 * The fictional business: an obviously generic hair salon (« Salon Exemple »,
 * "Example Salon", מספרת דוגמה), at an obviously fictional address
 * (« 1 rue de l'Exemple »). No real name, no real place, no phone number.
 */
export const SAMPLE_SCRIPT: Record<SampleAgentLanguage, Script> = {
  fr: {
    greeting: "Salon Exemple, salon de coiffure. Le salon est ouvert du mardi au samedi.",
    hours: "Le salon est ouvert du mardi au samedi, de 9 h à 19 h. Il est fermé le dimanche et le lundi.",
    prices: "Une coupe coûte 35 euros, une coupe avec brushing 50 euros, et une couleur à partir de 70 euros.",
    address: "Le salon se trouve au 1 rue de l'Exemple.",
    booking: "Il reste de la place jeudi à 10 h et vendredi à 15 h. Ceci est un agent d'exemple : aucun rendez-vous n'est enregistré.",
    unknown: "Je n'ai pas cette information. Je connais les horaires, les prix, l'adresse et les créneaux disponibles.",
  },
  en: {
    greeting: "Example Salon, hair salon. The salon is open Tuesday to Saturday.",
    hours: "The salon is open Tuesday to Saturday, from 9 am to 7 pm. It is closed on Sunday and Monday.",
    prices: "A haircut is 35 euros, a cut and blow-dry 50 euros, and colour starts at 70 euros.",
    address: "The salon is at 1 Example Street.",
    booking: "There is space on Thursday at 10 am and Friday at 3 pm. This is a sample agent: no appointment is recorded.",
    unknown: "I don't have that information. I know the opening hours, the prices, the address and the free slots.",
  },
  he: {
    greeting: "מספרת דוגמה. המספרה פתוחה משלישי עד שבת.",
    hours: "המספרה פתוחה משלישי עד שבת, מ-9:00 עד 19:00. סגור בימי ראשון ושני.",
    prices: "תספורת עולה 35 אירו, תספורת עם פן 50 אירו, וצבע החל מ-70 אירו.",
    address: "המספרה נמצאת ברחוב הדוגמה 1.",
    booking: "יש מקום ביום חמישי ב-10:00 וביום שישי ב-15:00. זהו סוכן לדוגמה: שום תור לא נרשם.",
    unknown: "אין לי את המידע הזה. אני יודע את שעות הפתיחה, המחירים, הכתובת והמועדים הפנויים.",
  },
};

// Keywords per topic, all languages together (a caller may mix them). Checked
// in this order: the first topic with a match wins.
const KEYWORDS: Array<[Exclude<SampleTopic, "greeting" | "unknown">, RegExp]> = [
  ["booking", /rendez|r[ée]serv|cr[ée]neau|dispo|appointment|book|slot|available|free|תור|לקבוע|פנוי/i],
  ["prices", /prix|tarif|co[uû]t|combien|price|cost|how much|מחיר|עולה|כמה/i],
  ["hours", /heure|horaire|ouvert|ferm|hours|open|close|when|שעות|פתוח|סגור|מתי/i],
  ["address", /adresse|o[uù] (se trouve|êtes|etes)|situ[ée]|address|where|located|כתובת|איפה|נמצא/i],
];

/** The topic of a question (empty → the opening greeting). */
export function sampleTopic(question: string): SampleTopic {
  const q = question.trim();
  if (!q) return "greeting";
  for (const [topic, re] of KEYWORDS) if (re.test(q)) return topic;
  return "unknown";
}

/** fr / en / he as asked, anything else → fr (the contract's own default). */
export function sampleLanguage(value: unknown): SampleAgentLanguage {
  return value === "en" || value === "he" ? value : "fr";
}

/** The fixed answer for a turn. Pure. */
export function sampleAnswer(question: string, language: SampleAgentLanguage): string {
  return SAMPLE_SCRIPT[language][sampleTopic(question)];
}

export type SampleAgentRequest = { question: string; language: SampleAgentLanguage };

/**
 * The turn from a parsed body: `question` (the current contract; `caller_said`
 * as a fallback) and `language`. A non-object → null (400).
 */
export function parseSampleAgentBody(body: unknown): SampleAgentRequest | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  const q = typeof b.question === "string" ? b.question : typeof b.caller_said === "string" ? b.caller_said : "";
  return { question: q.slice(0, 500), language: sampleLanguage(b.language) };
}

/**
 * The public test's preset questions for the SAMPLE (the vox page's chips):
 * an id per topic, its text per language. Only for the sample's exact URL; a
 * visitor's own agent always gets the fixed test question.
 */
export const SAMPLE_QUESTION_IDS = ["hours", "prices", "address", "booking"] as const;
export type SampleQuestionId = (typeof SAMPLE_QUESTION_IDS)[number];
export const SAMPLE_QUESTIONS: Record<SampleAgentLanguage, Record<SampleQuestionId, string>> = {
  fr: {
    hours: "Quels sont vos horaires d'ouverture ?",
    prices: "Combien coûte une coupe ?",
    address: "Quelle est votre adresse ?",
    booking: "Je voudrais prendre rendez-vous.",
  },
  en: {
    hours: "What are your opening hours?",
    prices: "How much is a haircut?",
    address: "Where are you located?",
    booking: "I'd like to book an appointment.",
  },
  he: {
    hours: "מה שעות הפתיחה שלכם?",
    prices: "כמה עולה תספורת?",
    address: "איפה אתם נמצאים?",
    booking: "אפשר לקבוע תור?",
  },
};
