// The wizard's client-side address check (V6): the STATIC part of the
// server's rule (lib/net/safe-url.ts checkAgentUrlShape: https, no user
// info, an allowed port), so an obvious mistake is caught before anything is
// sent. The server checks again, with DNS, at create time.
// safe-url.ts is server-only (node:dns), so the allowed ports are NOT typed
// here: the server page reads ALLOWED_PORTS and hands them over as a prop.
// scripts/tests/vox-wizard.test.ts proves this check agrees with the
// server's shape check on a table of addresses.

export type WizardUrlProblem = "empty" | "invalid" | "not_https" | "userinfo" | "port";

export function wizardUrlProblem(raw: string, allowedPorts: readonly number[]): WizardUrlProblem | null {
  const s = raw.trim();
  if (!s) return "empty";
  let url: URL;
  try {
    url = new URL(s);
  } catch {
    // « www.shop.example »: nothing says https. The sentence that says what to type, not « not valid ».
    return /^https:/i.test(s) ? "invalid" : "not_https";
  }
  if (url.protocol !== "https:") return "not_https";
  if (url.username || url.password) return "userinfo";
  const port = url.port ? Number(url.port) : 443;
  if (!allowedPorts.includes(port)) return "port";
  if (!url.hostname) return "invalid";
  return null;
}

/**
 * Why the server refused this address (400 unsafe_url), told from what was TYPED only: a mistake of form, a local
 * address, or else a name with no public address. The server never says whether a name was unknown or led to a private
 * address (lib/net/safe-url.ts), so neither does the page: both read « not_found ».
 */
export type RefusedAddress = WizardUrlProblem | "local" | "not_found";

export function refusedAddress(raw: string, allowedPorts: readonly number[]): RefusedAddress {
  const shape = wizardUrlProblem(raw, allowedPorts);
  if (shape) return shape;
  const host = new URL(raw.trim()).hostname.toLowerCase().replace(/\.$/, "");
  // An IP address typed as such and refused is not a public one (the URL parser writes every IPv4 form as a.b.c.d).
  const ip = host.startsWith("[") || /^\d+(\.\d+){3}$/.test(host);
  return ip || host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") ? "local" : "not_found";
}

/** The refusals the help's « accepted addresses » answers. */
export function addressHelpWanted(reason: string | null | undefined): boolean {
  return reason === "not_https" || reason === "local" || reason === "not_found";
}
