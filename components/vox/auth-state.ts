// V4: the states the vox sign-in / sign-up server actions hand back to their
// forms (app/vox-site/[locale]/auth-actions.ts). Plain data: a password is
// never sent back, only the e-mail the visitor typed.

export type VoxSignInError = "credentials" | "missing" | "generic";
export type VoxSignInState = { error?: VoxSignInError; email?: string };

export type VoxSignUpError = "invalid" | "exists" | "exists_google" | "rate_limited" | "generic";
export type VoxSignUpState = { error?: VoxSignUpError; email?: string };

export type VoxFormAction<S> = (state: S, formData: FormData) => Promise<S>;

/** The vox sign-in page's notices (?notice=…): anything else shows nothing. */
export const VOX_SIGN_IN_NOTICES = ["reset", "created"] as const;
export type VoxSignInNotice = (typeof VOX_SIGN_IN_NOTICES)[number];

export function signInNotice(raw: unknown): VoxSignInNotice | null {
  return (VOX_SIGN_IN_NOTICES as readonly unknown[]).includes(raw) ? (raw as VoxSignInNotice) : null;
}
