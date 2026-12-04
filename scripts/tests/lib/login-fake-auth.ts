// Fake "@/auth" for scripts/tests/login-google-hint.test.ts: nobody is signed
// in, and no sign-in runs (a render never calls the page's server actions).
export async function auth() {
  return null;
}

export async function signIn(): Promise<never> {
  throw new Error("fake @/auth: a render never signs in");
}
