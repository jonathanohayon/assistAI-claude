// V4: the frame of the vox account pages (sign-in, sign-up, forgotten
// password, reset, verification): the page head is the kit's PageHead; this
// is the form under it on the kit's card (.vx-panel: white, radius card,
// shadow card, no border; .vx-auth__panel adds the layout only) and its
// one-line notices.
import type { ReactNode } from "react";

export function AuthPanel({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="vx-wrap vx-auth">
      <div className="vx-panel vx-auth__panel" data-auth-card="">{children}</div>
      {aside ? <div className="vx-auth__aside">{aside}</div> : null}
    </div>
  );
}

/**
 * One sentence about the form: "error" (red rule, role alert) or "info"
 * (ultramarine rule, role status). Rendered only when there is something to
 * say: an alert / status inserted into the page is announced.
 */
export function AuthNotice({ tone, children, id }: { tone: "error" | "info"; children: ReactNode; id?: string }) {
  return (
    <p
      id={id}
      role={tone === "error" ? "alert" : "status"}
      className={tone === "error" ? "vx-auth__notice vx-auth__notice--error" : "vx-auth__notice"}
    >
      {children}
    </p>
  );
}

/** The "ou" between Google and the e-mail form. */
export function AuthOr({ label }: { label: string }) {
  return (
    <p className="vx-auth__or">
      <span>{label}</span>
    </p>
  );
}
