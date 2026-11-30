import type { Metadata } from "next";

import { defaultVoxAuthPageDeps } from "../auth-deps";
import { renderSignInPage, voxAuthMetadata } from "../auth-render";

// V4: "/connexion", the vox sign-in (a vox account only: users.site = 'vox').
// Signed in already → "Mes agents". Per request (the session is read here).
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  return voxAuthMetadata((await params).locale, "signIn");
}

export default async function VoxSignInPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ notice?: string | string[] }>;
}) {
  return renderSignInPage((await params).locale, await searchParams, await defaultVoxAuthPageDeps());
}
