// V4: the vox session as the shell and the account pages read it. SERVER ONLY.
//
// The session is read ON THE SERVER (the vox layout is per request anyway):
// no request from the browser to learn whether someone is signed in. It is a
// vox session only: Auth.js reads it within currentSite() (SITE2,
// lib/auth/session-jwt.ts), and the cookie is host-only, so a reception
// account reads as signed out here.
//
// Fail-open to "signed out": a failed read shows the public header, never an
// error page.

type SessionRead = () => Promise<{ user?: { id?: string | null; email?: string | null } | null } | null>;

const realRead: SessionRead = async () => (await import("@/auth")).auth();

/** The signed-in user's id on the vox site, or null. */
export async function voxSessionUserId(read: SessionRead = realRead): Promise<string | null> {
  try {
    const id = (await read())?.user?.id;
    return typeof id === "string" && id ? id : null;
  } catch {
    return null;
  }
}

/** The header's one fact: is a vox account signed in? */
export async function voxSignedIn(read: SessionRead = realRead): Promise<boolean> {
  return (await voxSessionUserId(read)) !== null;
}

/** The signed-in vox account's e-mail, or null (the verification link's prefill). */
export async function voxSessionEmail(read: SessionRead = realRead): Promise<string | null> {
  try {
    const email = (await read())?.user?.email;
    return typeof email === "string" && email ? email : null;
  } catch {
    return null;
  }
}
