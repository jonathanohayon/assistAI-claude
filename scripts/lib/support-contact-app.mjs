// The SUPPORT-CONTACT app (VP 18/12): a SECOND `next start` of the run's OWN
// build, on the same throwaway database, with prod's switches PLUS a MOCK
// support WhatsApp number (SUPPORT_WHATSAPP, read by the SERVER at request
// time: lib/support-whatsapp.ts). Prod sets SUPPORT_WHATSAPP; the run's main
// server does not (five other pages' suites read its absence), so the main
// server's env stays exactly as it is and only this app carries the number.
//
// SCOPED to suite 94 (modal-trap) step (g): the deferred trial gate WITH its
// support button. The runner starts the app right before that suite, hands
// its origin to that suite alone (SUPPORT_CONTACT_ENV), and stops it (exact
// PID) right after; a run without that suite never starts it.
//   standalone:  --support-contact-port <port>  (Chromium only)
//   --base-url:  --support-contact-base-url <url>  (an already-started app of
//                the same build with SUPPORT_WHATSAPP=SUPPORT_CONTACT_MOCK)
// Without either, step (g) prints ONE « skipped: … » line naming the flags.
// Pinned by scripts/tests/browser-support-contact-app.test.ts.

/** The standalone flag: the port of the second app (from the caller's range). */
export const SUPPORT_CONTACT_PORT_FLAG = "--support-contact-port";

/** The --base-url flag: an already-started app with the mock number. */
export const SUPPORT_CONTACT_BASE_URL_FLAG = "--support-contact-base-url";

/** What the suite reads: the second app's origin. */
export const SUPPORT_CONTACT_ENV = "BROWSER_SUPPORT_CONTACT_BASE_URL";

/** The suites that read it (discovered names): the app is started for these alone. */
export const SUPPORT_CONTACT_SUITES = Object.freeze(["modal-trap"]);

/**
 * The mock support number: +33 1 99 00 xx xx, a range reserved for fiction
 * (ARCEP: never assigned to a subscriber). The repo is public: never a real number.
 */
export const SUPPORT_CONTACT_MOCK = "+33199001234";

/** The digits the wa.me link carries (supportWhatsapp strips the leading +). */
export const SUPPORT_CONTACT_MOCK_DIGITS = SUPPORT_CONTACT_MOCK.replace(/^\+/, "");

/** The support link's start on the second app (lib/support-contact.ts builds `<this><greeting>`). Kept here: the browser suites carry no domain (browser-fixtures-guard). */
export const SUPPORT_CONTACT_LINK_PREFIX = `https://wa.me/${SUPPORT_CONTACT_MOCK_DIGITS}?text=`;

/** The second app's env: the given (prod-switched) env with the mock number on top. Nothing else changes. */
export function withSupportContact(env) {
  return { ...env, SUPPORT_WHATSAPP: SUPPORT_CONTACT_MOCK };
}

/** The extra env a suite gets: the origin for the suites that read it, nothing for the others. */
export function supportContactSuiteEnv(suiteName, origin) {
  return origin && SUPPORT_CONTACT_SUITES.includes(suiteName) ? { [SUPPORT_CONTACT_ENV]: origin.replace(/\/$/, "") } : {};
}

/** Does this run start the second app before `suiteName`? (standalone, the flag given, that suite.) */
export function startsSupportContactApp(suiteName, supportContactPort) {
  return !!supportContactPort && SUPPORT_CONTACT_SUITES.includes(suiteName);
}

/**
 * The option's problem (a usage sentence), or null. `otherPorts`: the run's other ports.
 * @param {{ standalone: boolean, supportContactPort: number, supportContactBaseUrl: string, engine: string, otherPorts: number[] }} o
 * @returns {string | null}
 */
export function supportContactOptionProblem({ standalone, supportContactPort, supportContactBaseUrl, engine, otherPorts }) {
  if (supportContactPort && supportContactBaseUrl) return `${SUPPORT_CONTACT_PORT_FLAG} and ${SUPPORT_CONTACT_BASE_URL_FLAG} are exclusive`;
  if (supportContactBaseUrl && standalone) return `${SUPPORT_CONTACT_BASE_URL_FLAG} goes with --base-url (the support-contact app must share the run's database); standalone, use ${SUPPORT_CONTACT_PORT_FLAG} <port>`;
  if (!supportContactPort) return null;
  if (!standalone) return `${SUPPORT_CONTACT_PORT_FLAG} is for standalone mode (the run starts the second app itself); with --base-url pass ${SUPPORT_CONTACT_BASE_URL_FLAG}`;
  if (!Number.isInteger(supportContactPort) || supportContactPort < 1024 || supportContactPort > 65535) return `${SUPPORT_CONTACT_PORT_FLAG} needs a <port> from your range`;
  if (engine === "webkit") return `${SUPPORT_CONTACT_PORT_FLAG} is Chromium only (the standalone WebKit run serves https through a TLS front this app does not have)`;
  if (otherPorts.includes(supportContactPort)) return `${SUPPORT_CONTACT_PORT_FLAG} ${supportContactPort} must differ from the run's other ports (${otherPorts.filter(Boolean).join(", ")})`;
  return null;
}
