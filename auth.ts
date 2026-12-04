import NextAuth, { type DefaultSession } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import Google from "next-auth/providers/google";
import { cookies } from "next/headers";

import { credentialsAuthorize } from "@/lib/auth/credentials-authorize";
import { credentialsDeps } from "@/lib/auth/credentials-deps";
import { googleSignIn } from "@/lib/auth/google-sign-in";
import { sessionJwt } from "@/lib/auth/session-jwt";
import { sessionJwtDeps } from "@/lib/auth/session-jwt-deps";
import { consumeSignupSessionToken, SIGNUP_SESSION_PROVIDER } from "@/lib/auth/signup-session";
import { currentSite } from "@/lib/auth/account-lookup";
import { AUTH_BASE_PATH, siteGuardedSignIn, siteRedirect } from "@/lib/auth/site-auth";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
    } & DefaultSession["user"];
  }
}

const { handlers, auth, signIn: authJsSignIn, signOut, unstable_update } = NextAuth({
  // Mounted under /api/admin/auth/* to avoid colliding with the existing
  // /api/auth/login + /api/auth/callback Google OAuth flow used by
  // Calendar/Sheets refresh-token auth (/api/auth/callback: local dev only).
  basePath: AUTH_BASE_PATH,
  // Trust the proxy's host header (Railway). Combined with AUTH_URL
  // env var (canonical public origin), Auth.js generates correct redirects.
  // SITE3: with SITE_HOSTS set and AUTH_URL unset, the origin is the
  // request's allow-listed host instead (lib/auth/site-auth.ts: the handler
  // wrapper in auth-handlers.ts, X-Forwarded-Host set by proxy.ts).
  trustHost: true,
  // Idle timeout: 1 h without activity = signed out. With the JWT strategy
  // every session read re-issues the cookie with a fresh 1 h expiry
  // (updateAge only throttles database sessions), but only where the
  // Set-Cookie can reach the browser: proxy.ts renews it on full page loads
  // of a signed-in user (lib/auth/session-renewal.ts), and IdleWatcher pings
  // the session endpoint on user activity (client navigations, in-page work;
  // lib/auth/session-keepalive.ts). The server-side
  // auth() calls cannot (next-auth drops their Set-Cookie). IdleWatcher also
  // signs an idle open tab out on the client.
  session: { strategy: "jwt", maxAge: 60 * 60, updateAge: 60 * 5 },
  // One static page (Auth.js takes one value). On the vox site, proxy.ts
  // sends /login to vox's own sign-in page (lib/auth/sign-in-path.ts).
  pages: { signIn: "/login", error: "/login" },
  providers: [
    Credentials({
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      // lib/auth/credentials-authorize.ts: an account with no usable password
      // (the "" sentinel) is always refused; guess limits per client IP and
      // per account × IP (the request carries the IP headers).
      authorize: (creds, request) => credentialsAuthorize(creds, credentialsDeps, request),
    }),
    // The session of a correct sign-up code (POST /api/auth/verify-code): a
    // one-time server-side token, never sent to the browser, consumed here
    // (single use, 60 s, this site, a VERIFIED account only). Not a form:
    // nothing on any page posts to it. lib/auth/signup-session.ts.
    Credentials({
      id: SIGNUP_SESSION_PROVIDER,
      name: SIGNUP_SESSION_PROVIDER,
      credentials: { token: {} },
      authorize: async (creds) => consumeSignupSessionToken(creds?.token, await currentSite()),
    }),
    // Sign-in / sign-up via Google. Reutilise le meme OAuth client que le flux
    // Calendar/Sheets (GOOGLE_CLIENT_ID/SECRET) mais sur un redirect URI propre
    // (/api/admin/auth/callback/google) et avec les scopes par defaut
    // (openid email profile) — aucun refresh-token offline demande ici.
    Google({
      clientId: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    }),
  ],
  callbacks: {
    // SITE3: post-sign-in / sign-out redirects stay on the request's site
    // origin and refuse any other origin (lib/auth/site-auth.ts). With
    // SITE_HOSTS unset or AUTH_URL set: Auth.js's default, verbatim.
    redirect: (params) => siteRedirect(params),
    // Google find-or-create (and the sign-up cookies: plan, locale, door):
    // lib/auth/google-sign-in.ts. Credentials sign-ins pass straight through.
    signIn: async ({ account, profile }) => googleSignIn({ account, profile }, await cookies()),
    // Sign-in binds the token to the account's current password (pwfp);
    // every later request re-reads the row and a password clear / set /
    // change ends every older session: lib/auth/session-jwt.ts. SITE2: both
    // reads are within currentSite(), so a token whose account is on
    // another site ends the session.
    jwt: (params) => sessionJwt(params, sessionJwtDeps),
    session: ({ session, token }) => {
      if (token.sub) session.user.id = token.sub;
      return session;
    },
  },
});

export { handlers, auth, signOut, unstable_update };

// Every server action signs in through this one: on a site whose auth is
// pinned to reception (AUTH_URL set, a non-reception site) a Google start or
// a redirecting signIn returns AUTH_UNAVAILABLE before Auth.js runs
// (lib/auth/site-auth.ts siteGuardedSignIn / siteAuthAvailable).
export const signIn = siteGuardedSignIn(authJsSignIn, { site: currentSite });
