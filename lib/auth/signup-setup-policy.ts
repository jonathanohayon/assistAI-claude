// The password step's constants, in a module with NO imports: the check-inbox
// page (lib/auth/check-inbox.ts) reads them, and lib/auth/signup-setup.ts
// (database, provisioning, e-mail) must not be in that page's import chain
// (lib/email.ts imports check-inbox.ts: a cycle otherwise).

/** Validity of a setup handed out by a right code, in minutes. */
export const SETUP_TTL_MINUTES = 10;
