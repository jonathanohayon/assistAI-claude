import type { Metadata } from "next";

import { defaultVoxAuthPageDeps } from "../auth-deps";
import { renderSignUpPage, voxAuthMetadata } from "../auth-render";

// V4: "/inscription", the vox sign-up: the account is created on the vox site
// (users.site = 'vox'), signed in, then asked for its e-mail code.
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  return voxAuthMetadata((await params).locale, "signUp");
}

export default async function VoxSignUpPage({ params }: { params: Promise<{ locale: string }> }) {
  return renderSignUpPage((await params).locale, await defaultVoxAuthPageDeps());
}
