// VP 17/12: the DEFERRED trial's line (the account's trial could not start; an
// admin starts it later). « Votre essai n'a pas encore pu démarrer. Notre équipe
// s'en occupe : contactez-nous si vous êtes pressé. », « contactez-nous » being
// the support WhatsApp link (built by the page's server: lib/support-contact.ts,
// handed down as `waUrl`). Unset → the sentence without its contact clause (never
// « contactez-nous » without a way to contact). No e-mail promise, no pay link.
// It takes no cause: the pages hand it nothing but the link.
// A server component.
import type { voxT } from "./i18n";

type T = ReturnType<typeof voxT>;

/** `inPanel`: inside a panel row's value (the billing page): a bare span, as the reused line there. */
export function TrialDeferredLine({ t, waUrl, inPanel = false }: { t: T; waUrl: string | null; inPanel?: boolean }) {
  const body = waUrl
    ? t.rich("account.trialDeferred.line", {
        contact: (chunks) => (
          <a className="vx-lnk" href={waUrl} target="_blank" rel="noopener noreferrer" data-support-wa>
            {chunks}
          </a>
        ),
      })
    : t("account.trialDeferred.lineNoContact");
  if (inPanel) return <span data-trial-deferred>{body}</span>;
  return (
    <p className="vx-note vx-account__add" data-trial-deferred>
      {body}
    </p>
  );
}
