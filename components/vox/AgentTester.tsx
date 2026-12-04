"use client";

// J3, the landing's tester (F4 .try): "Collez l'adresse de votre agent" +
// "Tester", and beside it what will happen ("Tamara enverra une requête
// d'essai à cette adresse."). The page renders it ONLY when the server read
// PUBLIC_AGENT_TEST=on (hero-flags.ts); this file reads no environment.
// The result line exists only after the visitor's own test: the server HTML
// holds no time. The sentences come from the shared mapping
// (test-result.ts); a 404 (the test is off) hides the whole block.
import { useId, useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";

import { Button } from "./Button";
import { Input } from "./Field";
import type { VoxLocale } from "./locales";
import { runPublicAgentTest } from "./public-agent-test";
import { publicTesterMessage, type PublicTesterState as TesterState } from "./test-result";

export function AgentTester({ locale }: { locale: VoxLocale }) {
  const [url, setUrl] = useState("");
  const [state, setState] = useState<TesterState>(null);
  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (state === "running") return;
    const typed = url.trim();
    if (!typed) {
      setState("empty");
      return;
    }
    setState("running");
    setState(await runPublicAgentTest(typed, locale));
  };
  return <AgentTesterView locale={locale} url={url} state={state} onUrl={setUrl} onSubmit={onSubmit} />;
}

export function AgentTesterView({
  locale,
  url,
  state,
  onUrl,
  onSubmit,
}: {
  locale: VoxLocale;
  url: string;
  state: TesterState;
  onUrl: (v: string) => void;
  onSubmit: (e: FormEvent<HTMLFormElement>) => void;
}) {
  const t = useTranslations("Vox");
  const id = useId();
  // 404: the public test is off → the block disappears (no empty container).
  if (state !== null && typeof state === "object" && state.kind === "off") return null;
  const line = publicTesterMessage(state, locale);
  const settled = state !== null && typeof state === "object";
  return (
    <form className="vx-try" onSubmit={onSubmit} noValidate data-vx-try="">
      <label className="vx-try__label" htmlFor={id}>
        {t("tryAgent.label")}
      </label>
      <div className="vx-try__row">
        <Input
          mono
          id={id}
          type="url"
          inputMode="url"
          autoComplete="off"
          spellCheck={false}
          placeholder={t("tryAgent.placeholder")}
          value={url}
          onChange={(e) => onUrl(e.target.value)}
          aria-describedby={`${id}-note ${id}-res`}
        />
        <Button type="submit" size="sm" aria-busy={state === "running" || undefined}>
          {t("tryAgent.submit")}
        </Button>
      </div>
      <p className="vx-try__note" id={`${id}-note`}>
        {t("tryAgent.note")}
      </p>
      <p className={settled && state.kind === "ok" ? "vx-try__res vx-try__res--ok" : "vx-try__res"} id={`${id}-res`} role="status">
        {line ? t(line.key, line.values) : null}
      </p>
    </form>
  );
}
