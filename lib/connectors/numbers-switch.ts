// Site switch for connector NUMBERS (B5): env CONNECTOR_NUMBERS =
//   unset / anything else = "off" (default): the propose / claim routes answer
//     404 { error: "connector_numbers_off" }; nothing is read, bought or called;
//   "dry": a FAKE provider (lib/phone/dry-provider.ts): deterministic mock
//     numbers (+1555…), the same DB rows, ZERO Twilio / LiveKit calls (the real
//     provider module is never even imported). For dev and FE captures;
//   "admin": the REAL path (Twilio + LiveKit, real money) for a signed-in ADMIN
//     session only; every other session gets connector_numbers_off. For the
//     VP's real purchase test;
//   "on": the REAL path for every account.
// The routes ALSO need CONNECTORS_WRITE to allow the write (B4's gate first).
// The kill switch: setting it to off (or unsetting it) stops every purchase at
// once. It never blocks a RELEASE: a number already bought is released on
// delete / by the cleanup whatever this switch says (stopping the cost is
// always allowed). Zero imports.
export type ConnectorNumbersSwitch = "off" | "dry" | "admin" | "on";

export function connectorNumbersMode(env: Record<string, string | undefined> = process.env): ConnectorNumbersSwitch {
  const v = (env.CONNECTOR_NUMBERS ?? "").trim().toLowerCase();
  return v === "dry" || v === "admin" || v === "on" ? v : "off";
}

/** Which provider this SESSION gets: null = refused (connector_numbers_off). */
export function connectorNumbersProvider(mode: ConnectorNumbersSwitch, sessionIsAdmin: boolean): "dry" | "twilio" | null {
  if (mode === "dry") return "dry";
  if (mode === "on" || (mode === "admin" && sessionIsAdmin)) return "twilio";
  return null;
}

/**
 * Whether the number step is OPEN for this session: the ONE rule the wizard
 * (compte/wizard-source.ts), the agents page and /aide/demarrer read. A
 * signed-out visitor (the public start page) is not an admin.
 */
export function connectorNumbersOpen(sessionIsAdmin: boolean, env: Record<string, string | undefined> = process.env): boolean {
  return connectorNumbersProvider(connectorNumbersMode(env), sessionIsAdmin) !== null;
}

export const CONNECTOR_NUMBERS_OFF = { status: 404, body: { error: "connector_numbers_off" } } as const;

/**
 * The countries a connector number can be bought in. IL at launch; FR stays
 * out until the per-tenant time zone work (G2) lands. Anything else → 400
 * country_unavailable.
 */
export const CONNECTOR_NUMBER_COUNTRIES: readonly string[] = ["IL"];

/** The E.164 prefix a REAL number of each allowed country must carry. */
export const COUNTRY_E164_PREFIX: Readonly<Record<string, string>> = { IL: "+972" };

export function connectorNumberCountry(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const c = raw.trim().toUpperCase();
  return CONNECTOR_NUMBER_COUNTRIES.includes(c) ? c : null;
}
