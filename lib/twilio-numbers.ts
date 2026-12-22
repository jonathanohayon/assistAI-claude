// Twilio phone-number provisioning helpers. Used during onboarding to give
// each new tenant their own dedicated phone line, attached to the shared
// SIP trunk that forwards to LiveKit.

import { containsPattern } from "@/lib/connectors/number-contains";
import { PurchaseUnknownError } from "@/lib/phone/purchase-unknown";

const TWILIO_API = "https://api.twilio.com/2010-04-01";

/** The BUY request's timeout (VP 04/12): past it the outcome is UNKNOWN (PurchaseUnknownError), never "nothing bought". */
export const TWILIO_PURCHASE_TIMEOUT_MS = 20_000;
/** The available-numbers SEARCH's timeout: past it the search fails (the propose route's 502 search_failed). */
export const TWILIO_SEARCH_TIMEOUT_MS = 8_000;
/**
 * Whether the search asks Twilio to leave out numbers that require an address
 * (ExcludeLocalAddressRequired=true). OFF: enable once confirmed in the Twilio
 * console that IL Local numbers may require an address.
 */
export const TWILIO_SEARCH_EXCLUDE_ADDRESS_REQUIRED = false;
/** Each page of the READ-ONLY list of the account's numbers. */
export const TWILIO_LIST_TIMEOUT_MS = 20_000;
/** The list's page size and page ceiling (50 000 numbers: far above this account). */
const LIST_PAGE_SIZE = 1000;
const LIST_MAX_PAGES = 50;

interface TwilioCreds {
  accountSid: string;
  authToken: string;
}

const requireCreds = (): TwilioCreds => {
  const accountSid = process.env.TWILIO_ACCOUNT_SID;
  const authToken = process.env.TWILIO_AUTH_TOKEN;
  if (!accountSid || !authToken) {
    throw new Error(
      "Twilio non configuré (TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN manquant)",
    );
  }
  return { accountSid, authToken };
};

const authHeader = (creds: TwilioCreds): string =>
  `Basic ${Buffer.from(`${creds.accountSid}:${creds.authToken}`).toString("base64")}`;

/** For the read-only module lib/twilio-number-countries.ts. */
export function twilioAuth(): { accountSid: string; header: string } {
  const creds = requireCreds();
  return { accountSid: creds.accountSid, header: authHeader(creds) };
}

export interface AvailableNumber {
  phoneNumber: string;
  friendlyName: string;
  locality: string;
  region: string;
  capabilities: { voice?: boolean; sms?: boolean; mms?: boolean };
}

/**
 * Search for an available local phone number to purchase.
 * countryCode is ISO 3166-1 alpha-2 (e.g. "US", "IL", "FR").
 */
export async function searchAvailableNumbers(opts: {
  countryCode: string;
  areaCode?: string;
  limit?: number;
  voiceEnabled?: boolean;
  /** Validated digits only (lib/connectors/number-contains.ts): sent as Contains=%<digits>% ("anywhere"). */
  contains?: string;
}): Promise<AvailableNumber[]> {
  const creds = requireCreds();
  const params = new URLSearchParams({
    PageSize: String(opts.limit ?? 5),
  });
  if (opts.areaCode) params.set("AreaCode", opts.areaCode);
  if (opts.voiceEnabled !== false) params.set("VoiceEnabled", "true");
  if (opts.contains) params.set("Contains", containsPattern(opts.contains));
  if (TWILIO_SEARCH_EXCLUDE_ADDRESS_REQUIRED) params.set("ExcludeLocalAddressRequired", "true");

  const url = `${TWILIO_API}/Accounts/${creds.accountSid}/AvailablePhoneNumbers/${opts.countryCode}/Local.json?${params}`;
  // Bounded: a hung search throws (TimeoutError) instead of holding the request.
  const res = await fetch(url, { headers: { Authorization: authHeader(creds) }, signal: AbortSignal.timeout(TWILIO_SEARCH_TIMEOUT_MS) });
  if (!res.ok) {
    const err = await res.text();
    throw new Error(`Twilio search ${res.status}: ${err.slice(0, 300)}`);
  }
  const data = (await res.json()) as {
    available_phone_numbers?: Array<{
      phone_number: string;
      friendly_name: string;
      locality: string;
      region: string;
      capabilities?: Record<string, boolean>;
    }>;
  };
  return (data.available_phone_numbers ?? []).map((n) => ({
    phoneNumber: n.phone_number,
    friendlyName: n.friendly_name,
    locality: n.locality ?? "",
    region: n.region ?? "",
    capabilities: n.capabilities ?? {},
  }));
}

export interface PurchasedNumber {
  sid: string;
  phoneNumber: string;
  friendlyName: string;
}

/**
 * Buy a Twilio number and attach it to our shared SIP trunk so all calls
 * forward to LiveKit. The trunk's Origination URI handles SIP routing.
 *
 * ⚠️ Étape suivante obligatoire : après l'achat, le numéro doit aussi être
 * ajouté à l'allow-list du trunk inbound LiveKit via addNumberToTrunk()
 * (lib/livekit-sip.ts), sinon LiveKit rejette les appels entrants.
 */
export async function purchaseNumber(opts: {
  phoneNumber: string;
  trunkSid?: string;
  friendlyName?: string;
}): Promise<PurchasedNumber> {
  const creds = requireCreds();
  const trunkSid = opts.trunkSid ?? process.env.TWILIO_TRUNK_SID;
  if (!trunkSid) {
    throw new Error("TWILIO_TRUNK_SID manquant — impossible d'attacher au trunk");
  }

  const body = new URLSearchParams({
    PhoneNumber: opts.phoneNumber,
    TrunkSid: trunkSid,
    VoiceMethod: "POST",
  });
  if (opts.friendlyName) body.set("FriendlyName", opts.friendlyName);

  const url = `${TWILIO_API}/Accounts/${creds.accountSid}/IncomingPhoneNumbers.json`;
  // The outcome is UNKNOWN (the number may be bought) on: a timeout, a
  // dropped connection, a 5xx, or a 2xx whose body can't be read. A 4xx is a
  // refusal: nothing bought.
  let res: Response;
  try {
    res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: authHeader(creds),
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: body.toString(),
      signal: AbortSignal.timeout(TWILIO_PURCHASE_TIMEOUT_MS),
    });
  } catch (e) {
    throw new PurchaseUnknownError(`Twilio purchase: no answer (${e instanceof Error ? e.name : "error"})`);
  }
  if (!res.ok) {
    const err = await res.text().catch(() => "");
    if (res.status >= 500) throw new PurchaseUnknownError(`Twilio purchase ${res.status}: ${err.slice(0, 400)}`);
    throw new Error(`Twilio purchase ${res.status}: ${err.slice(0, 400)}`);
  }
  let data: { sid?: string; phone_number?: string; friendly_name?: string };
  try {
    data = (await res.json()) as typeof data;
  } catch (e) {
    throw new PurchaseUnknownError(`Twilio purchase: unreadable answer (${e instanceof Error ? e.name : "error"})`);
  }
  if (!data.sid || !data.phone_number) throw new PurchaseUnknownError("Twilio purchase: answer without sid / number");
  return {
    sid: data.sid,
    phoneNumber: data.phone_number,
    friendlyName: data.friendly_name ?? "",
  };
}

/**
 * READ-ONLY: the numbers this Twilio account holds (IncomingPhoneNumbers),
 * every page, optionally only those with this exact FriendlyName. Never buys,
 * never releases. COMPLETE or it throws: a non-2xx page, a page timing out
 * (TWILIO_LIST_TIMEOUT_MS each), an unreadable or malformed page, or more
 * than LIST_MAX_PAGES pages → an error, never a partial list.
 */
export async function listIncomingNumbers(opts: { friendlyName?: string } = {}): Promise<PurchasedNumber[]> {
  const creds = requireCreds();
  const params = new URLSearchParams({ PageSize: String(LIST_PAGE_SIZE) });
  if (opts.friendlyName) params.set("FriendlyName", opts.friendlyName);
  let next: string | null = `/2010-04-01/Accounts/${creds.accountSid}/IncomingPhoneNumbers.json?${params}`;
  const out: PurchasedNumber[] = [];
  for (let page = 0; next && page < LIST_MAX_PAGES; page++) {
    const res = await fetch(`https://api.twilio.com${next}`, {
      headers: { Authorization: authHeader(creds) },
      signal: AbortSignal.timeout(TWILIO_LIST_TIMEOUT_MS),
    });
    if (!res.ok) {
      const err = await res.text().catch(() => "");
      throw new Error(`Twilio list ${res.status}: ${err.slice(0, 300)}`);
    }
    const data = (await res.json()) as {
      incoming_phone_numbers?: Array<{ sid: string; phone_number: string; friendly_name: string }>;
      next_page_uri?: string | null;
    };
    // A page without its list is a PARTIAL answer, never "no numbers on this
    // page": the reverse check (lib/connectors/stale-numbers.ts) must never
    // count a row stale from an incomplete list.
    if (!Array.isArray(data.incoming_phone_numbers)) throw new Error("Twilio list: a page without incoming_phone_numbers");
    for (const n of data.incoming_phone_numbers) out.push({ sid: n.sid, phoneNumber: n.phone_number, friendlyName: n.friendly_name ?? "" });
    next = data.next_page_uri ?? null;
  }
  if (next) throw new Error(`Twilio list: more than ${LIST_MAX_PAGES} pages`);
  return out;
}

/**
 * Release a number back to Twilio (stops billing). Idempotent — silently
 * succeeds if the number is already gone.
 */
export async function releaseNumber(sid: string): Promise<void> {
  if (!sid) return;
  const creds = requireCreds();
  const url = `${TWILIO_API}/Accounts/${creds.accountSid}/IncomingPhoneNumbers/${sid}.json`;
  const res = await fetch(url, {
    method: "DELETE",
    headers: { Authorization: authHeader(creds) },
  });
  if (!res.ok && res.status !== 404) {
    const err = await res.text();
    // The status as a field: the release-failure classifier
    // (lib/connectors/release-failure.ts) reads it, never the text.
    throw Object.assign(new Error(`Twilio release ${res.status}: ${err.slice(0, 300)}`), { status: res.status });
  }
}
