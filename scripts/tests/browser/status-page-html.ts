// Suite 95 captures (--captures only): the server render of the status pages a browser cannot reach
// without a test hook in product code:
//   - the /compte ERROR page (components/vox/AccountStatusPage.tsx VoxAccountError, what
//     compte/error.tsx mounts): no route throws under the harness's mock data;
//   - the vox root ERROR page (components/vox/StatusPage.tsx VoxError, what ../error.tsx mounts
//     inside VoxStatusFrame when the /compte LAYOUT throws): the layout's reads are fail-open.
// The capture swaps a live page's <main> content for this markup (the live page's own CSS and
// chrome draw it: the shell for the first, the public header + footer for the second); nothing is
// clicked afterwards. The messages: the account scope (the first) and the public scope (the
// second), as the real boundaries get them.
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { VoxAccountError } from "../../../components/vox/AccountStatusPage";
import { voxClientMessages } from "../../../components/vox/client-messages";
import { VoxError } from "../../../components/vox/StatusPage";
import { VoxIntlProvider } from "../../../components/vox/VoxIntlProvider";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };

export function statusPageHtml(locale: "fr" | "en", which: "account-error" | "root-error"): string {
  const scope = which === "account-error" ? "account" : "public";
  const page = which === "account-error" ? h(VoxAccountError, { retry() {} }) : h(VoxError, { retry() {} });
  return renderToStaticMarkup(h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale, timeZone: "UTC", messages: voxClientMessages(locale, scope) }, page)));
}
