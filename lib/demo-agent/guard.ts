// The demo agent's rule AFTER the model: an answer that says a number the text doesn't hold, or a phone number, an
// e-mail address or a web address that isn't EXACTLY in the text, is never spoken. PURE.
//
// What it catches: invented figures (prices, times, percentages, quantities), written in digits or in words (fr, en,
// he). What it can NOT catch: an invention without a number, or a number of the text given to the wrong thing.
// When in doubt it refuses: the caller then hears « I don't have that information », never a wrong price.
//
// Numbers are compared by value: « 1 200 », « 1,200 », « 1.200 » and « 1200 » are one number, « 4,50 » and « 4.5 »
// too. The digits « 1,200 » are always read as a thousand, on both sides, so a figure copied from the text matches.
//
// Contacts: those of the text are taken out of the answer first, then ANY contact left refuses it. So a digit changed,
// a digit more, a number cut in two, digits said as words, a longer domain: all refused.
import type { SampleAgentLanguage } from "@/lib/sample-agent";

export type GuardRefusal = "number" | "url" | "email" | "phone";

// ── Digits ──────────────────────────────────────────────────────────────────────────────────────────────────

/** One spelling for the digits and the spaces (Arabic digits, full-width digits, no-break spaces). */
function plainDigits(s: string): string {
  return s
    .normalize("NFKC")
    .replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x660))
    .replace(/[\u06f0-\u06f9]/g, (c) => String(c.charCodeAt(0) - 0x6f0))
    .replace(/[\u00a0\u2007\u2009\u202f]/g, " ")
    .replace(/[\u2010-\u2015\u2212]/g, "-")
    // Invisible marks could split a number in two.
    .replace(/[\u200b-\u200f\u2060\ufeff\u202a-\u202e\u2066-\u2069]/g, "");
}

const GROUPED = String.raw`(?<!\d)\d{1,3}(?:([ .,'’])\d{3})(?:\1\d{3})*(?!\d)(?:[.,]\d{1,2}(?!\d))?`;
const NUMBER_RE = new RegExp(`${GROUPED}|\\d+(?:[.,]\\d+)?`, "g");

/** The value of one written number, as a canonical string (« 1200 », « 4.5 »). */
function digitValue(raw: string): string {
  let s = raw;
  const grouped = !/^0/.test(raw) && new RegExp(`^${GROUPED}$`).test(raw);
  if (grouped) {
    const sep = /[ .,'’]/.exec(raw)![0];
    // The decimals, if any, come after the last group and use the other sign.
    const tail = /[.,]\d{1,2}$/.exec(raw)?.[0] ?? "";
    s = raw.slice(0, raw.length - tail.length).split(sep).join("") + tail.replace(",", ".");
  } else s = raw.replace(",", ".");
  const [whole, frac = ""] = s.split(".");
  const w = whole.replace(/^0+(?=\d)/, "");
  const f = frac.replace(/0+$/, "");
  return f ? `${w}.${f}` : w;
}

type Found = { value: string; start: number; end: number };

function digitNumbers(s: string): Found[] {
  return [...s.matchAll(NUMBER_RE)].map((m) => {
    const end = m.index + m[0].length;
    const v = digitValue(m[0]);
    // « 10k » is ten thousand.
    const k = /^ ?k(?![\p{L}\p{N}])/iu.exec(s.slice(end));
    return { value: k ? String(Number(v) * 1000) : v, start: m.index, end };
  });
}

// ── Words ───────────────────────────────────────────────────────────────────────────────────────────────────

type Words = { small: Record<string, number>; big: Record<string, number>; and: string[] };
const FR: Words = {
  small: {
    un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7, huit: 8, neuf: 9, dix: 10, onze: 11, douze: 12, treize: 13, quatorze: 14,
    quinze: 15, seize: 16, vingt: 20, vingts: 20, trente: 30, quarante: 40, cinquante: 50, soixante: 60, septante: 70, huitante: 80, octante: 80, nonante: 90,
  },
  big: { cent: 100, cents: 100, mille: 1000, million: 1e6, millions: 1e6, milliard: 1e9, milliards: 1e9 },
  and: ["et"],
};
const EN: Words = {
  small: {
    one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
    sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  },
  big: { hundred: 100, thousand: 1000, million: 1e6, billion: 1e9 },
  and: ["and"],
};
const HE: Words = {
  small: {
    אחד: 1, אחת: 1, שניים: 2, שתיים: 2, שני: 2, שתי: 2, שלוש: 3, שלושה: 3, שלושת: 3, ארבע: 4, ארבעה: 4, ארבעת: 4, חמש: 5, חמישה: 5, שש: 6, שישה: 6, שבע: 7,
    שבעה: 7, שמונה: 8, תשע: 9, תשעה: 9, עשר: 10, עשרה: 10, עשרים: 20, שלושים: 30, ארבעים: 40, חמישים: 50, שישים: 60, שבעים: 70, שמונים: 80, תשעים: 90,
  },
  big: { מאה: 100, מאתיים: 200, מאות: 100, אלף: 1000, אלפיים: 2000, אלפים: 1000, מיליון: 1e6, מיליארד: 1e9 },
  and: [],
};
const WORDS: Record<SampleAgentLanguage, Words> = { fr: FR, en: EN, he: HE };

type Token = { small?: number; big?: number; and?: true; start: number; end: number };

/** « neuf » also means « new »: a number only before something one counts, or inside a longer number. */
const COUNTED_FR = /^[\s-]+(?:euros?|centimes?|dollars?|shekels?|heures?|minutes?|secondes?|jours?|semaines?|mois|ans?|années?|degrés?|grammes?|kilos?|litres?|personnes?|tasses?|places?|pour cent|fois|cents?|mille|millions?)(?![\p{L}])/iu;

function tokenOf(word: string, l: SampleAgentLanguage, s: string, start: number, end: number): Token | null {
  const w = WORDS[l];
  const read = (x: string): Omit<Token, "start" | "end"> | null =>
    Object.hasOwn(w.small, x) ? { small: w.small[x] } : Object.hasOwn(w.big, x) ? { big: w.big[x] } : w.and.includes(x) ? { and: true } : null;
  let t = read(word);
  // Hebrew glues « and / at / to / from / the » to the word.
  if (!t && l === "he" && /^[ובלכמשה]/.test(word)) t = read(word.slice(1));
  // « Monday » is « second day ».
  if (t?.small === 2 && l === "he" && /יום\s+$/.test(s.slice(0, start))) return null;
  return t ? { ...t, start, end } : null;
}

/** The numbers written in words. A lone « one » is an article, never a number. */
function wordNumbers(s: string, l: SampleAgentLanguage): Found[] {
  const lower = s.toLowerCase();
  const runs: Token[][] = [];
  let run: Token[] = [];
  let last = -1;
  for (const m of lower.matchAll(/\p{L}[\p{L}\p{M}]*/gu)) {
    const t = tokenOf(m[0], l, lower, m.index, m.index + m[0].length);
    const joined = last >= 0 && /^[\s-]+$/.test(lower.slice(last, m.index));
    if (!t || !joined) {
      if (run.length) runs.push(run);
      run = [];
    }
    if (t && !(t.and && !run.length)) run.push(t);
    last = m.index + m[0].length;
  }
  if (run.length) runs.push(run);

  const out: Found[] = [];
  for (const r of runs) {
    // A run may hold several numbers side by side (« deux trois »): a new one starts when it can't extend the last.
    let total = 0;
    let part = 0;
    let prev = Infinity;
    let begin = -1;
    let end = -1;
    let parts = 0;
    const flush = () => {
      if (begin < 0) return;
      const value = total + part;
      const lone = parts === 1;
      const skip = value === 1 || (lone && value === 9 && l === "fr" && lower.slice(begin, end) === "neuf" && !COUNTED_FR.test(lower.slice(end)));
      if (!skip) out.push({ value: String(value), start: begin, end });
      total = part = parts = 0;
      prev = Infinity;
      begin = -1;
    };
    for (const t of r) {
      if (t.and) continue;
      if (t.small !== undefined) {
        const n = t.small;
        const twenties = l === "fr" && n === 20 && part % 100 === 4; // quatre-vingt
        const teen = (l === "fr" && n >= 10 && n <= 16 && (prev === 60 || prev === 80)) || (l === "fr" && n >= 7 && n <= 9 && prev === 10) || (l === "he" && n === 10 && prev < 10);
        if (twenties) part = part - 4 + 80;
        else if (teen || begin < 0 || (part === 0 && total > 0) || part % 100 === 0 || (n < 10 && prev >= 20 && prev < 100)) part += n;
        else {
          flush();
          part = n;
        }
        prev = twenties ? 80 : l === "fr" && teen && n === 10 ? 10 : n;
      } else {
        const b = t.big!;
        const dual = l === "he" && (b === 200 || b === 2000); // already « two hundred », « two thousand »
        if (b < 1000) part = dual ? part + b : (part % 100 || 1) * b + (part - (part % 100));
        else {
          total += dual ? part + b : (part || 1) * b;
          part = 0;
        }
        prev = 100;
      }
      if (begin < 0) begin = t.start;
      end = t.end;
      parts++;
    }
    flush();
  }
  return out;
}

// ── Links, addresses, phone numbers ─────────────────────────────────────────────────────────────────────────

const URL_RE =
  /https?:|\bwww\b|(?<![\p{L}\p{N}])[\p{L}\p{N}-]+\.(?:com|net|org|info|biz|fr|io|co|ai|app|dev|shop|store|site|online|me|eu|be|ch|ca|uk|us|il|de|es|it|lu|nl|pt|paris|xyz|example|test)(?![\p{L}\p{N}])|\bdot (?:com|net|org|fr|co|io)\b|\bpoint (?:com|net|org|fr|io)\b|נקודה (?:קום|קו)(?!\p{L})|\bslash\b/iu;
const EMAIL_RE = /@|\b(?:arobase|arobas|at sign)\b|שטרודל|כרוכית/iu;

function hasPhone(s: string, words: Found[]): boolean {
  for (const m of s.matchAll(/\+?\(?\d(?:[\s().\-/]{0,2}\d)+/g)) {
    const raw = m[0].trim();
    const digits = raw.replace(/\D/g, "");
    if (raw.startsWith("+") && digits.length >= 7) return true;
    if (/^\d{3}[\s.-]\d{4}$/.test(raw)) return true;
    // The start of a number, cut short: « 01 23 45 ».
    if (/^0\d(?: \d\d){2,}$/.test(raw)) return true;
    if (digits.length < 8) continue;
    // A price in the millions, a range of years or a date is not a phone number.
    if (!raw.startsWith("0") && new RegExp(`^${GROUPED}$`).test(raw)) continue;
    if (/^(?:19|20)\d{2}\s?[-/]\s?(?:19|20)\d{2}$/.test(raw) || /^\d{1,2}[/.-]\d{1,2}[/.-]\d{4}$/.test(raw) || /^\d{4}-\d{2}-\d{2}$/.test(raw)) continue;
    return true;
  }
  // A number read out: four numbers or more in a row with nothing but commas between them.
  const all = [...digitNumbers(s), ...words].sort((a, b) => a.start - b.start);
  let row = 1;
  for (let i = 1; i < all.length; i++) {
    row = /^[\s,.-]*$/.test(s.slice(all[i - 1].end, all[i].start)) ? row + 1 : 1;
    if (row >= 4) return true;
  }
  return false;
}

// ── The text's own contacts ─────────────────────────────────────────────────────────────────────────────────

// Each of the three takes the LONGEST writing and refuses to stop in the middle of one: a contact that is a part of a
// longer one is not that contact.
const EMAIL_ADDRESS = /(?<![\p{L}\p{N}._%+'/@-])[\p{L}\p{N}._%+'-]+@(?:[\p{L}\p{N}-]+\.)+\p{L}{2,}(?![\p{L}\p{N}_@/-])(?!\s*\.[\p{L}\p{N}])/gu;
const HOST = String.raw`((?:[\p{L}\p{N}-]+\.)+\p{L}{2,})(?![\p{L}\p{N}_@-])(?!\s*\.[\p{L}\p{N}])`;
/** In the text, the domain of a whole address; in an answer, a domain alone (no https, no path). */
const TEXT_DOMAIN = new RegExp(String.raw`(?:https?:\/\/|(?<![\p{L}\p{N}@._/-]))${HOST}`, "giu");
const ANSWER_DOMAIN = new RegExp(String.raw`(?<![\p{L}\p{N}@._:/-])${HOST}(?![:/]\S)(?!\/)`, "giu");
/** Digits with at most one space, dot or dash between two of them; « +33 (0)1 » and « (555) 010 » too. */
const PHONE_RUN = /(?<![\p{L}\p{N}+])(?:\+ ?\d{1,3}[ .-]?\(0\)[ .-]?|\+ ?|\(\+?\d{1,4}\)[ .-]?)?\d(?:[ .-]?\d)*(?![\p{L}\p{N}])/gu;
const BETWEEN = String.raw`[\s().,/-]*`;

/** The digits, with « + » for an international number: « 0033 1 » and « +33 (0)1 » are « +331 ». */
function phoneKey(raw: string): string {
  const s = raw.replace(/(\+ ?\d{1,3}[ .-]?)\(0\)/, "$1");
  const digits = s.replace(/\D/g, "");
  return s.includes("+") ? `+${digits}` : digits.replace(/^0033(?=[1-9]\d{8}$)/, "+33");
}

/**
 * The phone numbers of the text. « +33 1… » may also be said « 01… » (the same number). NOT the reverse: a national
 * number doesn't say its country (« 050 123 4567 » exists in several), so « +33 » would be a guess.
 */
function textPhones(s: string): string[] {
  const out: string[] = [];
  for (const m of s.matchAll(PHONE_RUN)) {
    if (!hasPhone(m[0], [])) continue;
    const key = phoneKey(m[0]);
    // Other digits right beside it (the next line, « 45 67/89 »): kept only when it is long enough to be whole.
    const cut = new RegExp(`\\d${BETWEEN}$`).test(s.slice(Math.max(0, m.index - 20), m.index)) || new RegExp(`^${BETWEEN}\\d`).test(s.slice(m.index + m[0].length));
    if (cut && key.replace("+", "").length < (key.startsWith("+33") ? 11 : 10)) continue;
    out.push(key);
    if (/^\+33[1-9]\d{8}$/.test(key)) out.push(`0${key.slice(3)}`);
  }
  return out;
}

const NUMBER_WORDS = new Set([...Object.values(WORDS).flatMap((w) => [...Object.keys(w.small), ...Object.keys(w.big)]), "zéro", "zero", "oh", "אפס"]);
NUMBER_WORDS.delete("une"); // never a digit read out
const isNumber = (w: string) => /^\d/.test(w) || NUMBER_WORDS.has(w.toLowerCase());

/** More digits heard just before or after a phone number would make it another one. « …89, 7 jours sur 7 » is fine. */
function runsOn(before: string, after: string): boolean {
  const b = new RegExp(`(\\d|(?<!\\p{L})\\p{L}+)${BETWEEN}$`, "u").exec(before);
  if (b && isNumber(b[1])) return true;
  const a = new RegExp(`^(${BETWEEN})(\\d+|\\p{L}+)(?:[ -]*(\\p{L}+))?`, "u").exec(after);
  if (!a || !isNumber(a[2])) return false;
  return !(/[,(]|\.\s/.test(a[1]) && a[3] && !isNumber(a[3]));
}

/** What the text allows an answer to say. */
export type TextFacts = {
  /** Every number, by value: digits, and words in any of the three languages. */
  numbers: ReadonlySet<string>;
  /** « tel:0123456789 », « mail:contact@example.com », « web:example.com ». */
  contacts: ReadonlySet<string>;
};

const LANGUAGES = ["fr", "en", "he"] as const;
/** Takes the place of a contact: neither a digit, a letter nor a space, so what surrounds it is never joined. */
const TAKEN = "\ue000";

export function factsOfText(text: string): TextFacts {
  let s = plainDigits(text);
  const contacts = new Set<string>();
  // The addresses first: the domain of an e-mail address is not a site of the business.
  s = s.replace(EMAIL_ADDRESS, (m) => (contacts.add(`mail:${m.toLowerCase()}`), TAKEN));
  for (const m of s.matchAll(TEXT_DOMAIN)) {
    const host = m[1].toLowerCase();
    contacts.add(`web:${host}`);
    contacts.add(`web:${host.replace(/^www\.(?=.+\.)/, "")}`);
  }
  for (const p of textPhones(s)) contacts.add(`tel:${p}`);
  // The digits of an address or of a phone number are not figures: « 01 23 45 67 89 » doesn't make « 45 euros » true.
  // Only what is surely a phone number: a row of prices stays a row of prices.
  const figures = s
    .replace(TEXT_DOMAIN, (m, host: string) => (/\p{L}.*\./u.test(host) && URL_RE.test(m) ? TAKEN : m))
    .replace(PHONE_RUN, (m) => (/^(?:0\d|\+|\()|^\d{3}[ .-]\d{3}[ .-]\d{4}$/.test(m) && /^\D*(?:\d\D*){9,15}$/.test(m) && hasPhone(m, []) ? TAKEN : m));
  return { numbers: new Set([...digitNumbers(figures), ...LANGUAGES.flatMap((l) => wordNumbers(figures, l))].map((n) => n.value)), contacts };
}

/** `s` (plain digits) without the contacts the text holds. */
function withoutKnown(s: string, contacts: ReadonlySet<string>): string {
  return s
    .replace(EMAIL_ADDRESS, (m) => (contacts.has(`mail:${m.toLowerCase()}`) ? TAKEN : m))
    .replace(ANSWER_DOMAIN, (m) => (contacts.has(`web:${m.toLowerCase()}`) ? TAKEN : m))
    .replace(PHONE_RUN, (m, at: number, whole: string) =>
      contacts.has(`tel:${phoneKey(m)}`) && hasPhone(m, []) && !runsOn(whole.slice(0, at), whole.slice(at + m.length)) ? TAKEN : m,
    );
}

function anyContact(plain: string, language: SampleAgentLanguage): GuardRefusal | null {
  if (EMAIL_RE.test(plain)) return "email";
  if (URL_RE.test(plain)) return "url";
  return hasPhone(plain, wordNumbers(plain, language)) ? "phone" : null;
}

/** A web address, an e-mail address or a phone number in `s` that is not exactly in the text; null when there is none. */
export function contactIn(s: string, language: SampleAgentLanguage, facts?: TextFacts): GuardRefusal | null {
  const plain = plainDigits(s);
  return anyContact(facts ? withoutKnown(plain, facts.contacts) : plain, language);
}

/** Why `answer` may not be spoken, given what the text holds; null = it may. */
export function guardRefusal(answer: string, facts: TextFacts, language: SampleAgentLanguage): GuardRefusal | null {
  const s = withoutKnown(plainDigits(answer), facts.contacts);
  const contact = anyContact(s, language);
  if (contact) return contact;
  return [...digitNumbers(s), ...wordNumbers(s, language)].every((n) => facts.numbers.has(n.value)) ? null : "number";
}
