// Reception's top bar on a narrow phone: the logo, the language, « Admin » and the avatar did not fit side by
// side, and the whole page slid sideways (23/12: 65 px at 320 for an admin). On a phone the admin link lives in
// the avatar's menu; below 360 px the logo is its picture alone. The language select keeps its 9rem (#width fix,
// 16/12: a narrower one cuts the names).
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { UserMenuAdminLink } from "../../app/[locale]/dashboard/user-menu";

function main() {
  const link = renderToStaticMarkup(createElement(UserMenuAdminLink, { label: "Admin", onPick: () => {} }));
  // /admin has no localized version: a prefixed link would be a 404.
  assert.match(link, /^<a [^>]*href="\/admin"/, "the menu's admin link, not prefixed");
  assert.match(link, /class="[^"]*\bsm:hidden\b/, "phones only (the bar has it from sm)");
  const menu = readFileSync("app/[locale]/dashboard/user-menu.tsx", "utf8");
  assert.match(menu, /\{isAdmin \? <UserMenuAdminLink label=\{t\("admin"\)\} onPick=\{\(\) => setOpen\(false\)\} \/> : null\}/, "an admin only, named as in the bar, and the menu closes");
  assert.match(menu, /isAdmin = false/, "not said to be an admin → no link");

  const layout = readFileSync("app/[locale]/dashboard/layout.tsx", "utf8");
  const bar = layout.slice(layout.indexOf("<header data-sticky-header"), layout.indexOf("</header>"));
  const barLink = bar.match(/<NextLink\s+href="\/admin"\s+className="([^"]*)"/)?.[1] ?? "";
  assert.match(barLink, /^hidden\b.*\bsm:inline-flex\b/, "the bar's own admin link: from sm up");
  assert.match(bar, /isAdmin=\{me\?\.role === "admin"\}/, "the menu knows an admin by the same rule as the bar");
  assert.match(bar, /<Logo className="max-\[360px\]:\[&_\[data-wordmark\]\]:hidden" \/>/, "below 360 px (Tailwind's max-[360px] is « width < 360px »): the logo's picture alone (its aria-label stays)");
  console.log("reception-top-bar: ok");
}

main();
