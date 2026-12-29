// The address and the new password of a request's body.

/** The address sent, or "" (no address) when it is not a string or holds a NUL character. */
export function addressIn(body: Record<string, unknown>): string {
  const { email } = body;
  return typeof email === "string" && !email.includes("\0") ? email : "";
}

/** The new password sent, or null: a string without a NUL character. Its length is the shared rule's. */
export function newPasswordIn(body: Record<string, unknown>): string | null {
  const { password } = body;
  return typeof password === "string" && !password.includes("\0") ? password : null;
}
