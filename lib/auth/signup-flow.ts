// Neutral sign-up (VP): the code page's two steps, for every site, over
// injected I/O so the unit suite drives every branch with no DOM
// (scripts/tests/neutral-signup.test.ts). The pages' forms
// (app/[locale]/verify-email/verify-form.tsx, components/vox/VerifyEmailForm.tsx)
// only render what this answers.
//
//   step "code":     the e-mail + the code → verifySignupCode. A right code
//                    gives the step-2 token `setup`; NO session yet.
//   step "password": the password + its confirmation, checked HERE first
//                    (mismatch, under MIN_PASSWORD_LENGTH: no request), then
//                    setSignupPassword. Success → the SERVER's `next`, by a
//                    full page load (the header then reads the new session).
//
// `setup` is held in this closure ONLY: no getter, never returned, never put
// in the URL, storage, a log, a cookie or the DOM. A reload loses it, and the
// visitor asks for a new code: that is the intended cost.
//
// Client-safe: imports only client-safe modules.

import { MIN_PASSWORD_LENGTH } from "@/lib/auth/password-rules";
import { setSignupPassword, verifySignupCode, type CodeFetch } from "@/lib/auth/signup-code-client";

export type SignupFlowDeps = {
  fetch: CodeFetch;
  /** A full page load to the server's `next` (window.location.assign in the browser). */
  navigate(url: string): void;
};

/** What the code step shows after a submit. */
export type CodeResult = "password" | "invalid_code" | "rate_limited";

/**
 * What the password step shows after a submit:
 *   "navigating"    success: the page is leaving for the server's `next`;
 *   "mismatch"      the two fields differ (no request was sent);
 *   "too_short"     under MIN_PASSWORD_LENGTH (no request), or the server said so;
 *   "setup_expired" the token is no longer usable: back to the code step;
 *   "rate_limited"  a 429: stay, the token kept, « try again in a few minutes »;
 *   "retry_later"   a 5xx / the network: stay, the token kept, « try again later ».
 */
export type PasswordResult = "navigating" | "mismatch" | "too_short" | "setup_expired" | "rate_limited" | "retry_later";

export type SignupFlow = {
  submitCode(email: string, code: string): Promise<CodeResult>;
  submitPassword(password: string, confirmation: string): Promise<PasswordResult>;
  /** Drops the token (the visitor went back to the code step). */
  forget(): void;
};

/** The local checks of step 2, before any request. Null: send it. */
export function checkChosenPassword(password: string, confirmation: string): "mismatch" | "too_short" | null {
  if (password.length < MIN_PASSWORD_LENGTH) return "too_short";
  if (password !== confirmation) return "mismatch";
  return null;
}

export function createSignupFlow(deps: SignupFlowDeps): SignupFlow {
  let setup: string | null = null;
  return {
    async submitCode(email, code) {
      setup = null;
      const r = await verifySignupCode(email, code, { fetch: deps.fetch });
      if (r.kind !== "ok") return r.kind;
      setup = r.setup;
      return "password";
    },
    async submitPassword(password, confirmation) {
      const local = checkChosenPassword(password, confirmation);
      if (local) return local;
      if (setup === null) return "setup_expired";
      const r = await setSignupPassword(setup, password, { fetch: deps.fetch });
      switch (r.kind) {
        case "ok":
          setup = null;
          deps.navigate(r.next);
          return "navigating";
        case "invalid_setup":
          setup = null;
          return "setup_expired";
        case "too_short":
          return "too_short";
        case "rate_limited":
          return "rate_limited";
        default:
          return "retry_later";
      }
    },
    forget() {
      setup = null;
    },
  };
}
