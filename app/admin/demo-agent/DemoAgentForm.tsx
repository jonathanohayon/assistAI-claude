"use client";

// ADMIN-ONLY « Agent de démo »: one large text (what Tamara must know), « Essayer » beside it, « Publier » and
// « Revenir à la version précédente ». Sketch approved for build 23/12. The rules live in ./demo-agent-store.ts.
// Never imported by a tenant page.
import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { useModalDialog } from "@/lib/use-modal-dialog";

import { createDemoAgent, type DemoAgentState, type DemoSummary, type Language } from "./demo-agent-store";
import { PUBLISH_CLOSED, SITE_UNKNOWN, refusalLine } from "./demo-agent-words";

const RING = "focus-visible:focus-ring";
const PRIMARY = `min-h-11 rounded-full bg-[var(--color-primary)] px-5 text-sm font-semibold text-white hover:opacity-90 aria-disabled:opacity-50 ${RING}`;
const SECOND = `min-h-11 rounded-full border border-[var(--color-border)] bg-white px-5 text-sm font-semibold text-[var(--color-foreground)] hover:border-[var(--color-primary)] aria-disabled:opacity-50 ${RING}`;
const CARD = "min-w-0 rounded-3xl border border-[var(--color-border)] bg-white p-5 shadow-sm sm:p-6";
const HELP = "text-sm text-[var(--color-muted-foreground)]";
const FIELD = `w-full rounded-2xl border border-[var(--color-border)] bg-white p-3 text-base text-[var(--color-foreground)] ${RING}`;

const day = (at: string) => new Intl.DateTimeFormat("fr-FR", { day: "2-digit", month: "2-digit" }).format(new Date(at));
const hour = (at: string) => new Intl.DateTimeFormat("fr-FR", { hour: "2-digit", minute: "2-digit" }).format(new Date(at));
const when = (at: string) => `${day(at)} à ${hour(at)}`;
const usd = (n: number) => new Intl.NumberFormat("fr-FR", { style: "currency", currency: "USD" }).format(n);

/** A button that stays focusable while it can't act. */
function Act({ off, why, onClick, className, children }: { off?: boolean; /** The id of the line that says why it is off. */ why?: string; onClick: () => void; className: string; children: ReactNode }) {
  return (
    <button type="button" aria-disabled={off || undefined} aria-describedby={why} onClick={() => (off ? undefined : onClick())} className={className}>
      {children}
    </button>
  );
}

export function saveLine(s: Pick<DemoAgentState, "save" | "savedAt" | "saveRefusal">): string {
  if (s.save === "refused") return `Pas enregistré. ${s.saveRefusal ? refusalLine(s.saveRefusal) : ""}`.trim();
  if (s.save === "saved") return s.savedAt ? `Enregistré le ${when(s.savedAt)}` : "";
  return s.save === "conflict" ? "Pas enregistré." : "Enregistrement…";
}

/** What was understood: the name, the first sentence, the three questions with their answers, in both languages. */
export function SummaryView({ summary }: { summary: DemoSummary }) {
  const langs: readonly Language[] = ["fr", "en"];
  return (
    <div className="space-y-4">
      <div>
        <p className={HELP}>Nom</p>
        <p className="font-semibold break-words">{summary.name}</p>
      </div>
      <div className="grid gap-5 sm:grid-cols-2">
        {langs.map((l) => (
          <div key={l} lang={l} className="min-w-0 break-words">
            <p className="text-xs font-bold uppercase text-[var(--color-primary)]">{l}</p>
            <p className={`mt-1 ${HELP}`} lang="fr">
              Première phrase
            </p>
            <p>{summary.greeting[l]}</p>
            <p className={`mt-3 ${HELP}`} lang="fr">
              Les 3 questions proposées aux visiteurs
            </p>
            <dl className="space-y-2">
              {summary.questions[l].map((q) => (
                <div key={q.question}>
                  <dt className="font-semibold">{q.question}</dt>
                  <dd>{q.answer}</dd>
                </div>
              ))}
            </dl>
          </div>
        ))}
      </div>
      {summary.names?.length ? (
        <div>
          <p className={HELP}>Noms que Tamara saura reconnaître</p>
          <p className="break-words">{summary.names.join(", ")}</p>
        </div>
      ) : null}
    </div>
  );
}

function Confirm({ s, onCancel, onGo }: { s: DemoAgentState; onCancel: () => void; onGo: () => void }) {
  const ref = useRef<HTMLDivElement | null>(null);
  const cancelRef = useRef<HTMLButtonElement | null>(null);
  const id = useId();
  useModalDialog(s.confirm !== null, ref, onCancel, cancelRef);
  if (!s.confirm || typeof document === "undefined") return null;
  const c = s.confirm;
  const busy = s.busy !== null;
  const words =
    c.kind === "back"
      ? {
          title: "Revenir à la version précédente ?",
          line: `Le site reprendra la version du ${when(c.at)}, et son texte remplacera celui de cette page.`,
          lost: c.loses ? "Votre texte n'est pas publié : il sera perdu." : null,
          cancel: "Annuler",
          go: busy ? "Retour en cours…" : "Revenir à cette version",
        }
      : c.kind === "original"
        ? {
            title: "Revenir à la démo d'origine ?",
            line: "Le site montrera de nouveau la démo d'origine, celle des machines à café. Votre texte reste ici.",
            lost: null,
            cancel: "Annuler",
            go: busy ? "Retour en cours…" : "Revenir à la démo d'origine",
          }
      : c.kind === "other"
        ? { title: "Prendre l'autre texte ?", line: "L'autre texte remplacera celui de cette page.", lost: "Ce que vous avez écrit ici sera perdu.", cancel: "Annuler", go: busy ? "Chargement…" : "Prendre l'autre texte" }
        : { title: "Voici ce que Tamara a compris", line: "Le site changera dès que vous publiez.", lost: null, cancel: "Modifier le texte", go: busy ? "Publication…" : "Publier" };
  const summary = c.kind === "publish" || c.kind === "back" ? c.summary : null;
  return createPortal(
    <div ref={ref} role="dialog" aria-modal="true" tabIndex={-1} aria-labelledby={id} className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      {/* The text scrolls, the two buttons stay in sight: the focus on « Modifier le texte » never hides the start of what was understood. */}
      <div className={`flex max-h-full w-full flex-col overflow-hidden rounded-2xl bg-white text-[15px] text-[var(--color-foreground)] shadow-xl ${summary ? "max-w-3xl" : "max-w-md"}`}>
        <div
          data-confirm-text
          className="min-h-0 overflow-y-auto p-5 focus-visible:focus-ring sm:p-6"
          {...(summary ? { tabIndex: 0, role: "region", "aria-labelledby": id } : {})}
        >
          <h2 id={id} className="text-lg font-bold">
            {words.title}
          </h2>
          <p className={`mt-1 ${HELP}`}>{words.line}</p>
          {words.lost ? <p className="mt-2 font-semibold text-red-700">{words.lost}</p> : null}
          {summary ? (
            <div className="mt-4">
              <SummaryView summary={summary} />
            </div>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-col gap-3 border-t border-[var(--color-border)] p-4 sm:flex-row sm:justify-end sm:px-6">
          <button ref={cancelRef} type="button" aria-disabled={busy || undefined} onClick={onCancel} className={SECOND}>
            {words.cancel}
          </button>
          <Act off={busy} onClick={onGo} className={PRIMARY}>
            {words.go}
          </Act>
        </div>
      </div>
    </div>,
    document.body,
  );
}

export function DemoAgentForm({ fetchFn }: { fetchFn?: typeof fetch }) {
  const [store] = useState(() => createDemoAgent({ fetchImpl: fetchFn ?? ((u, i) => fetch(u, i)) }));
  const s = useSyncExternalStore(store.subscribe, store.get, store.get);
  useEffect(() => {
    void store.load();
    // Closing the section saves what is typed; closing the tab before a save asks first.
    const warn = (e: BeforeUnloadEvent) => {
      if (store.get().phase === "ready" && store.get().save !== "saved") e.preventDefault();
    };
    window.addEventListener("beforeunload", warn);
    return () => {
      window.removeEventListener("beforeunload", warn);
      void store.leave();
    };
  }, [store]);
  return <DemoAgentView s={s} act={store} />;
}

export type DemoAgentActions = Omit<ReturnType<typeof createDemoAgent>, "get" | "subscribe" | "leave" | "save"> & { save: () => unknown };

export function DemoAgentView({ s, act }: { s: DemoAgentState; act: DemoAgentActions }) {
  const ids = useId();
  if (s.phase === "loading") return <p role="status">Chargement…</p>;
  if (s.phase === "failed")
    return (
      <div role="alert" className="space-y-3">
        <p>L&apos;agent de démo n&apos;a pas pu être chargé. Rien n&apos;a changé sur le site.</p>
        <Act onClick={() => void act.load()} className={SECOND}>
          Réessayer
        </Act>
      </div>
    );
  const conflict = s.save === "conflict";
  const tooLong = s.text.length > s.limits.textMax;
  const nf = new Intl.NumberFormat("fr-FR");
  const stop = s.busy !== null || conflict || s.siteUnknown;
  const closed = s.publishOpen ? undefined : `${ids}-closed`;
  return (
    <div className="space-y-4" data-demo-agent>
      <div className={CARD}>
        <p>
          <strong>{s.siteUnknown ? SITE_UNKNOWN : s.published ? `Le site montre la version publiée le ${when(s.published.at)}.` : "Le site montre la démo d'origine (les machines à café)."}</strong>{" "}
          {s.changed && !s.siteUnknown ? <span className={HELP}>{s.published ? "Votre texte a changé depuis : personne ne le voit encore." : "Votre texte n'est pas publié : personne ne le voit encore."}</span> : null}
        </p>
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section className={CARD}>
          <h4 className="text-lg font-bold">
            <label htmlFor={`${ids}-text`}>Ce que Tamara doit savoir</label>
          </h4>
          <p id={`${ids}-help`} className={HELP}>
            Collez ici tout ce qui décrit l&apos;entreprise. Tamara ne répond qu&apos;avec ce texte.
          </p>
          <textarea
            id={`${ids}-text`}
            dir="auto"
            rows={18}
            value={s.text}
            readOnly={s.busy !== null}
            aria-describedby={`${ids}-help ${ids}-save`}
            aria-invalid={tooLong || undefined}
            onChange={(e) => act.setText(e.target.value)}
            className={`mt-3 min-h-72 resize-y leading-relaxed ${FIELD}`}
          />
          <p id={`${ids}-save`} role="status" className={`mt-2 ${s.save === "refused" || conflict ? "text-sm text-red-700" : HELP}`}>
            {saveLine(s)}
          </p>
          {tooLong ? (
            <p className="mt-1 text-sm text-red-700">
              {nf.format(s.text.length)} caractères, pour {nf.format(s.limits.textMax)} au plus.
            </p>
          ) : null}
          {s.save === "refused" ? (
            <Act onClick={() => void act.save()} className={`mt-2 ${SECOND}`}>
              Enregistrer de nouveau
            </Act>
          ) : null}
          {conflict ? (
            <div role="alert" className="mt-3 space-y-3 rounded-2xl border border-amber-400 bg-amber-50 p-4">
              <p>Le texte a été modifié ailleurs, dans un autre onglet ou par quelqu&apos;un d&apos;autre. Le vôtre est toujours ici.</p>
              <div className="flex flex-wrap gap-3">
                <Act onClick={() => void act.keepMine()} className={SECOND}>
                  Garder mon texte
                </Act>
                <Act onClick={act.askOther} className={SECOND}>
                  Prendre l&apos;autre texte
                </Act>
              </div>
            </div>
          ) : null}
        </section>

        <section className={CARD}>
          <h4 className="text-lg font-bold">Essayer</h4>
          <p className={HELP}>Avec votre texte. Le site ne change pas.</p>
          <form
            className="mt-3 space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              void act.ask();
            }}
          >
            <label htmlFor={`${ids}-question`} className="sr-only">
              Votre question
            </label>
            {/* The hidden copy gives the field its height, so a long question shows whole. Enter still asks, Shift+Enter goes to the next line. */}
            <div className="grid text-base">
              <div aria-hidden className="invisible col-start-1 row-start-1 min-w-0 whitespace-pre-wrap break-words border p-3">{`${s.question} `}</div>
              <textarea
                id={`${ids}-question`}
                dir="auto"
                rows={3}
                value={s.question}
                maxLength={s.limits.questionMax}
                autoComplete="off"
                placeholder="Votre question"
                onChange={(e) => act.setQuestion(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
                  e.preventDefault();
                  e.currentTarget.form?.requestSubmit();
                }}
                className={`col-start-1 row-start-1 min-w-0 resize-none overflow-hidden ${FIELD}`}
              />
            </div>
            <button type="submit" aria-disabled={s.tried.state === "asking" || !s.question.trim() || undefined} className={`w-full ${SECOND}`}>
              Demander
            </button>
          </form>
          <div role="status" className="mt-3 space-y-2" data-tried={s.tried.state}>
            {s.tried.state === "asking" ? <p className={HELP}>Tamara cherche la réponse…</p> : null}
            {s.tried.state === "refused" ? <p className="text-sm text-red-700">{refusalLine(s.tried.refusal)}</p> : null}
            {s.tried.state === "answered" ? (
              <>
                <p dir="auto" className="break-words rounded-2xl bg-slate-100 p-3">
                  {s.tried.answer}
                </p>
                {s.tried.known ? null : <p className={HELP}>Ajoutez l&apos;information dans le texte.</p>}
                {s.tried.known && s.tried.tooSlow ? (
                  <p className="text-sm text-amber-800">Trop lent pour un appel : au téléphone, Tamara dirait qu&apos;elle n&apos;a pas cette information.</p>
                ) : null}
              </>
            ) : null}
          </div>
          <dl className="mt-4 divide-y divide-[var(--color-border)] border-t border-[var(--color-border)] text-sm text-[var(--color-muted-foreground)]">
            <div className="flex justify-between gap-3 py-2">
              <dt>La voix</dt>
              <dd>étape suivante</dd>
            </div>
            <div className="flex justify-between gap-3 py-2">
              <dt>Parler au micro</dt>
              <dd>étape suivante</dd>
            </div>
            {s.spend ? (
              <div className="flex justify-between gap-3 py-2">
                <dt>Dépensé aujourd&apos;hui</dt>
                <dd>
                  {usd(s.spend.todayUsd)} sur {usd(s.spend.capUsd)}
                </dd>
              </div>
            ) : null}
          </dl>
        </section>
      </div>

      {s.spend && s.spend.todayUsd >= s.spend.capUsd ? <p className="text-sm text-red-700">{refusalLine({ code: "daily_limit", missing: [] })}</p> : null}
      <p role="status" className={s.refusal ? "text-sm text-red-700" : HELP}>
        {s.refusal
          ? refusalLine(s.refusal)
          : s.busy === "prepare"
            ? "Tamara lit votre texte. Cela peut prendre quelques secondes."
            : s.done === "published"
              ? "C'est publié. Le site peut mettre 30 secondes à changer."
              : s.done === "original"
                ? "La démo d'origine est de nouveau en ligne. Le site peut mettre 30 secondes à changer."
              : s.done === "back"
                ? "La version précédente est de nouveau publiée. Le site peut mettre 30 secondes à changer."
                : ""}
      </p>
      <p role="status" id={`${ids}-closed`} className="sm:text-right">
        {closed ? PUBLISH_CLOSED : ""}
      </p>
      <div className="flex flex-col gap-3 sm:flex-row sm:justify-end">
        {s.published ? (
          <Act off={stop} onClick={act.askOriginal} className={SECOND}>
            Revenir à la démo d&apos;origine
          </Act>
        ) : null}
        {s.previous && !("original" in s.previous) ? (
          <Act off={stop || !!closed} why={closed} onClick={act.askBack} className={SECOND}>
            Revenir à la version précédente
          </Act>
        ) : null}
        <Act off={stop || tooLong || !!closed} why={closed} onClick={() => void act.prepare()} className={PRIMARY}>
          Publier
        </Act>
      </div>
      <Confirm s={s} onCancel={act.closeConfirm} onGo={() => void (s.confirm?.kind === "back" ? act.back() : s.confirm?.kind === "original" ? act.original() : s.confirm?.kind === "other" ? act.takeOther() : act.publish())} />
    </div>
  );
}
