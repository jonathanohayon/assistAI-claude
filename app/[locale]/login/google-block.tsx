// The reception sign-in page's Google block (/<fr|en|he>/login, also used by
// leads): the "Continue with Google" button, the static "Signed up with
// Google? Use the Google button." line and the "or" separator. They render
// TOGETHER or not at all: the line never shows without the button.
// SERVER component (the action is the page's server action).
// Tested by scripts/tests/login-google-hint.test.ts.

export type LoginGoogleBlockProps = {
  /** The one condition that offers Google on this page (computed on the server). */
  show: boolean;
  action: (formData: FormData) => void | Promise<void>;
  buttonLabel: string;
  /** Login.googleHint: the same line for every visitor (no account lookup). */
  hint: string;
  orLabel: string;
};

export function LoginGoogleBlock({ show, action, buttonLabel, hint, orLabel }: LoginGoogleBlockProps) {
  if (!show) return null;
  return (
    <>
      <div className="flex flex-col gap-2">
        <form action={action}>
          <button
            type="submit"
            className="flex w-full items-center justify-center gap-2.5 rounded-full border border-[var(--color-border)] bg-white px-4 py-2.5 text-sm font-medium text-[var(--color-foreground)] shadow-xs transition-colors hover:border-[var(--color-primary)]/40 hover:bg-[var(--color-muted)]"
          >
            <svg viewBox="0 0 24 24" className="h-4 w-4" aria-hidden="true">
              <path
                fill="#4285F4"
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.27-4.74 3.27-8.1Z"
              />
              <path
                fill="#34A853"
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84A11 11 0 0 0 12 23Z"
              />
              <path
                fill="#FBBC05"
                d="M5.84 14.1a6.6 6.6 0 0 1 0-4.2V7.06H2.18a11 11 0 0 0 0 9.88l3.66-2.84Z"
              />
              <path
                fill="#EA4335"
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84C6.71 7.31 9.14 5.38 12 5.38Z"
              />
            </svg>
            {buttonLabel}
          </button>
        </form>
        <p className="text-center text-xs text-[var(--color-muted-foreground)]">{hint}</p>
      </div>

      <div className="flex items-center gap-3">
        <span className="h-px flex-1 bg-[var(--color-border)]" />
        <span className="text-[11px] uppercase tracking-wide text-[var(--color-muted-foreground)]">
          {orLabel}
        </span>
        <span className="h-px flex-1 bg-[var(--color-border)]" />
      </div>
    </>
  );
}
