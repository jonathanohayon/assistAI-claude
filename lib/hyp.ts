/**
 * HYP / Yaad Pay-Protocol helpers (signature faite côté HYP via APISign).
 * Docs: https://hypay.docs.apiary.io/introduction/pay-protocol
 *
 * Porté depuis le projet shabespresso puis adapté à l'abonnement Tamara :
 *   - paiement one-shot d'une période (mensuel/annuel), pas de panier
 *   - bi-devise ILS (Coin=1) / EUR (Coin=3) résolue depuis la locale tenant
 *   - l'Order envoyé à HYP = l'uuid d'une ligne payment_orders (opaque), le
 *     handler de retour s'y fie pour connaître plan/montant/devise attendus.
 *
 * On réutilise le compte marchand HYP de shabespresso (mêmes env vars).
 */

import { readHypReturn } from "@/lib/hyp-return";

export const HYP_BASE_URL = process.env.HYP_API_URL || "https://icom.yaad.net/p/";

// Template `tmp` HYP. Le "3" (vérifié empiriquement sur le masof) :
//   - n'affiche PAS le logo client lié au masof (= logo shabespresso, qu'on
//     ne veut pas vu qu'on réutilise son masof),
//   - a un champ nom VISIBLE (ClientName + ClientLName, type=text) que la
//     société de crédit exige — pré-rempli par nos params, éditable,
//   - PAS de champs adresse (city/street/zip) → formulaire lean.
// (tmp=7 n'avait pas de champ nom visible, d'où le rejet "חובה להזין שם".)
export const HYP_TEMPLATE_ID = "3";

/** Code devise HYP (`Coin`). 1 = ILS, 3 = EUR dans le Pay-Protocol. */
export const CURRENCY_COIN = { ILS: "1", EUR: "3" } as const;
export type Currency = keyof typeof CURRENCY_COIN;

/**
 * Devise de facturation selon la locale du tenant : hébreu → Israël → ILS,
 * français / anglais → Europe → EUR. (Décision produit 2026-06-03.)
 */
export function currencyForLocale(locale: string): Currency {
  return locale === "he" ? "ILS" : "EUR";
}

/**
 * `PageLang` HYP. Le masof 5603776126 n'a que les templates HEB et ENG, donc
 * le français retombe sur l'anglais (cf. shabespresso).
 */
export function pageLangFor(locale: string): "HEB" | "ENG" {
  return locale === "he" ? "HEB" : "ENG";
}

function creds() {
  const Masof = process.env.HYP_TERMINAL;
  const PassP = process.env.HYP_PASSP;
  const KEY = process.env.HYP_KEY;
  if (!Masof || !PassP || !KEY) {
    throw new Error(
      "HYP non configuré (HYP_TERMINAL / HYP_PASSP / HYP_KEY manquants)",
    );
  }
  return { Masof, PassP, KEY };
}

export type CreatePaymentInput = {
  /** uuid de la ligne payment_orders — envoyé tel quel comme `Order`. */
  orderId: string;
  /** Montant dans la devise choisie (ex : 129 pour 129 €). */
  amount: number;
  /** Code `Coin` HYP : "1" (ILS) | "3" (EUR). */
  coin: string;
  /** Libellé visible sur la page de paiement (≤ 160 chars). */
  info: string;
  pageLang: "HEB" | "ENG";
  /** URL de retour succès (le handler /callback). */
  successUrl: string;
  /** URL de retour annulation. */
  cancelUrl: string;
  email?: string;
  /** Prénom client — HYP/la société de crédit exige un nom prénom OU nom. */
  clientName?: string;
  /** Nom de famille client. */
  clientLName?: string;
  /**
   * Demande l'émission d'un token récurrent (Hok Keva, `HK=True`) pour pouvoir
   * recharger la carte plus tard sans la ressaisir. Le token + l'expiration
   * reviennent dans la réponse VERIFY (cf. extractCardFromVerify). Phase D —
   * activé via HYP_TOKENS_ENABLED côté create-payment.
   */
  issueToken?: boolean;
};

/**
 * Extrait les infos carte/token d'une réponse VERIFY HYP, de façon défensive.
 *
 * Pourquoi des noms de champs « flexibles » (Token|token, Tokef|TokenExp…) :
 * la réponse VERIFY de Yaad/HYP n'est pas un schéma fixe — les champs présents
 * et leur casse varient selon la configuration du masof (terminal marchand) et
 * les options activées côté HYP. On teste donc plusieurs alias connus pour
 * chaque info plutôt que de supposer un nom unique.
 *
 * Usage : stocker le token récurrent Hok Keva (HK=True, voir issueToken) qui
 * permet de recharger la carte aux renouvellements sans la ressaisir, et
 * l'affichage "•••• 1234" dans le billing. Renvoie des champs null si
 * absents — JAMAIS throw (un VERIFY sans token ne doit pas casser le callback
 * de paiement).
 */
export function extractCardFromVerify(raw: Record<string, string>): {
  token: string | null;
  tokenExp: string | null;
  last4: string | null;
  brand: string | null;
} {
  const token = raw.Token || raw.token || null;
  // Expiration carte au format Yaad (Tokef, MMYY).
  const tokenExp = raw.Tokef || raw.TokenExp || raw.tokef || null;
  // Numéro masqué : Yaad renvoie souvent L4digit, sinon les 4 derniers d'un
  // champ carte masqué.
  const masked = raw.L4digit || raw.CCard || raw.CardNum || raw.Hesh || "";
  const digits = masked.replace(/\D/g, "");
  const last4 = digits.length >= 4 ? digits.slice(-4) : null;
  const brand = raw.Brand || raw.CardComp || raw.CardType || null;
  return { token, tokenExp, last4, brand };
}

/**
 * Construit l'URL de paiement HYP (page hébergée). Passe par APISign&What=SIGN
 * pour que HYP signe lui-même la requête (HMAC-SHA256 côté HYP). Renvoie l'URL
 * finale vers laquelle rediriger le tenant.
 */
export async function createPaymentUrl(input: CreatePaymentInput): Promise<string> {
  const { Masof, PassP, KEY } = creds();

  const params = new URLSearchParams({
    action: "APISign",
    What: "SIGN",
    KEY,
    PassP,
    Masof,
    Amount: Number(input.amount).toFixed(2),
    Info: input.info.slice(0, 160) || "Tamara",
    Order: input.orderId,
    UTF8: "True",
    UTF8out: "True",
    Sign: "True",
    MoreData: "True",
    PageLang: input.pageLang,
    tmp: HYP_TEMPLATE_ID,
    Coin: input.coin,
    successUrl: input.successUrl,
    cancelUrl: input.cancelUrl,
  });
  // Token récurrent (Hok Keva) : demande à HYP d'émettre un token réutilisable
  // pour les renouvellements futurs. Le token revient dans le VERIFY.
  if (input.issueToken) params.set("HK", "True");
  if (input.email) params.set("email", input.email);
  // ClientName/ClientLName : la société de crédit refuse sans prénom NI nom
  // ("חובה להזין שם פרטי או משפחה"). Le template tmp court n'a pas de champ
  // nom à saisir, donc on le passe en paramètre.
  if (input.clientName) params.set("ClientName", input.clientName);
  if (input.clientLName) params.set("ClientLName", input.clientLName);

  const res = await fetch(`${HYP_BASE_URL}?${params.toString()}`);
  const body = (await res.text()).trim();

  if (!res.ok || !body.includes("signature=")) {
    throw new Error(`HYP APISign failed: ${body.slice(0, 300)}`);
  }

  return `${HYP_BASE_URL}?${body}`;
}

/**
 * Checks a HYP return (`search`: the address's query, as received).
 * VERIFY's CCode 0 says the return is AUTHENTIC; the card's own result is the
 * return's CCode. ok = both are 0. `raw`: the signed return's fields, under
 * whatever VERIFY answers itself. The caller binds Order/Amount/Coin to the DB.
 */
export async function verifyPayment(
  search: string,
): Promise<{ ok: boolean; ccode: string | null; raw: Record<string, string>; answered: boolean }> {
  const { Masof, PassP, KEY } = creds();
  const back = readHypReturn(search);
  if (!back) return { ok: false, ccode: null, raw: {}, answered: true };

  const ours = new URLSearchParams({ action: "APISign", What: "VERIFY", KEY, PassP, Masof });
  const res = await fetch(`${HYP_BASE_URL}?${ours.toString()}&${back.forwarded}`, { signal: AbortSignal.timeout(VERIFY_TIMEOUT_MS) });
  const answer = Object.fromEntries(new URLSearchParams((await res.text()).trim()));

  const authentic = res.ok && answer.CCode === "0";
  if (!authentic) return { ok: false, ccode: answer.CCode ?? null, raw: answer, answered: res.ok && !!answer.CCode };
  const ccode = back.fields.CCode;
  return { ok: ccode === "0", ccode, raw: { ...back.fields, ...answer, CCode: ccode }, answered: true };
}

/** The customer waits for it, twice at most (askProvider). */
const VERIFY_TIMEOUT_MS = 6000;

/** verifyPayment, asked once more when the provider gives no answer (unreachable, too slow, an error page). Null = still none. */
export async function askProvider(search: string): Promise<Awaited<ReturnType<typeof verifyPayment>> | null> {
  for (let tries = 0; tries < 2; tries++) {
    const verify = await verifyPayment(search).catch(() => null);
    if (verify?.answered) return verify;
  }
  return null;
}
