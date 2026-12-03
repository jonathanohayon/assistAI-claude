"use client";

// V4: "Continuer avec Google" on the vox sign-in and sign-up pages. A CLIENT
// sign-in (auth-client.ts startGoogleSignIn), never a server-action <form>:
// the vox CSP's form-action 'self' would block the form's redirect to
// accounts.google.com. After Google, Auth.js lands on `callbackUrl` (a vox
// path; lib/auth/site-auth.ts siteRedirect keeps it on the vox origin).
import { useTranslations } from "next-intl";
import { useState } from "react";

import { AuthNotice } from "./AuthPanel";
import { startGoogleSignIn } from "./auth-client";
import { Button } from "./Button";

export function GoogleButton({ callbackUrl }: { callbackUrl: string }) {
  const t = useTranslations("Vox");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const onClick = async () => {
    setBusy(true);
    setFailed(false);
    const r = await startGoogleSignIn(callbackUrl, { fetch: (u, i) => fetch(u, i) });
    if (r.ok) {
      window.location.assign(r.url);
      return;
    }
    setBusy(false);
    setFailed(true);
  };
  return (
    <div className="vx-auth__google">
      <Button variant="secondary" className="vx-auth__wide" onClick={onClick} disabled={busy} aria-busy={busy || undefined}>
        {t("auth.google")}
      </Button>
      {failed ? <AuthNotice tone="error">{t("auth.googleFailed")}</AuthNotice> : null}
    </div>
  );
}
