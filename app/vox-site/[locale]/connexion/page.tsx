import type { Metadata } from "next";

import { defaultVoxAuthPageDeps } from "../auth-deps";
import { renderSignInPage, voxAuthMetadata } from "../auth-render";

// V4: "/connexion", the vox sign-in (a vox account only: users.site = 'vox').
// Signed in already → callbackUrl (a relative vox path only) or "Mes agents";
// ?switch=1 shows the form all the same (components/vox/SignInAgain.tsx).
// The proxy sends Auth.js's /login redirects here, query kept: ?error=,
// ?notice=exists, ?callbackUrl= (auth-render.tsx). Per request.
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  return voxAuthMetadata((await params).locale, "signIn");
}

export default async function VoxSignInPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ notice?: string | string[]; error?: string | string[]; callbackUrl?: string | string[]; payment?: string | string[]; switch?: string | string[] }>;
}) {
  return renderSignInPage((await params).locale, await searchParams, await defaultVoxAuthPageDeps());
}
