// Can this site's account e-mails be sent? Asked by every route that sends
// one, before its shared handler and before the address is looked at, so the
// answer is the same for every address.
//
// Needed: the site's own sender (EMAIL_FROM_LEADS), the site's web address,
// which the links are built on (SITE_HOSTS), and the provider's key
// (RESEND_API_KEY). A missing sender also raises the shared daily alert.

import { alertSignupSenderMissing, siteSignupSenderReady, type SenderMissingAction } from "@/lib/site-email";
import { halfConfiguredSites } from "@/lib/sites-live";

import { CALL_CENTRES_SITE } from "./site";

export async function mailReady(action: SenderMissingAction): Promise<boolean> {
  if (!siteSignupSenderReady(CALL_CENTRES_SITE)) {
    await alertSignupSenderMissing(CALL_CENTRES_SITE, action);
    return false;
  }
  // The site is open here (./gate.ts): it is listed when only its address is missing.
  const hasWebAddress = !halfConfiguredSites().includes(CALL_CENTRES_SITE);
  return hasWebAddress && Boolean(process.env.RESEND_API_KEY);
}
