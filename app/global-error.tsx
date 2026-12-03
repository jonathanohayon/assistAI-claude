"use client";

// Task G: the app's ONE global error page (Next 16 allows a single
// app/global-error.tsx, shared by every root layout: reception's
// app/[locale], the plain roots of app/_root, and vox's app/vox-site/[locale]).
// It only shows when a ROOT LAYOUT itself throws (a page's error is caught by
// the nearest error.tsx inside its layout, e.g. app/vox-site/[locale]/error.tsx).
//
// It replaces the root layout, so it cannot know which site it is on (no
// layout, no request read in a client boundary). Hence SITE-NEUTRAL: no
// brand, no site's styles or fonts, French, English and Hebrew (reception has
// Hebrew users; each Hebrew element carries dir="rtl"), a retry and a link to
// "/" (relative: the home of whatever host the visitor is on, never another
// site's origin). No error detail (no message, no digest). noindex.
// The vox root layout is built not to reach it: its session read fails open
// to "signed out" (session-source.ts).
import Link from "next/link";

export default function GlobalError({ unstable_retry }: { error: Error & { digest?: string }; unstable_retry: () => void }) {
  return (
    <html lang="fr">
      <body>
        <title>Erreur · Error · שגיאה</title>
        <meta name="robots" content="noindex, nofollow" />
        <main>
          <h1 lang="fr">Cette page n&apos;a pas pu s&apos;afficher.</h1>
          <p lang="en">This page could not be shown.</p>
          <p lang="he" dir="rtl">לא ניתן היה להציג את הדף.</p>
          <p>
            <button type="button" onClick={() => unstable_retry()}>
              <span lang="fr">Réessayer</span> · <span lang="en">Try again</span> ·{" "}
              <span lang="he" dir="rtl">נסו שוב</span>
            </button>
          </p>
          <p>
            <Link href="/">
              <span lang="fr">Accueil</span> · <span lang="en">Home</span> ·{" "}
              <span lang="he" dir="rtl">דף הבית</span>
            </Link>
          </p>
        </main>
      </body>
    </html>
  );
}
