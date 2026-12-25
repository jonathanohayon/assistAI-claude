"use client";

// Under a passed test, on the set-up and the agent's page: what was asked and what the agent answered (the server's
// `exchange`, for the owner only, this answer only). The agent wrote the words, so they are TEXT: never HTML, no link
// made from them, their direction their own (<bdi>). Inside the result's live region, after its sentence, so a screen
// reader says them in that order. Held in the test's outcome: whatever voids the test takes them away.
import { useTranslations } from "next-intl";

import type { TestState } from "@/lib/connectors/client/connector-requests";

export function TestExchange({ test, demo }: { test: TestState; demo: boolean }) {
  const t = useTranslations("Vox");
  const said = test !== null && typeof test === "object" && test.kind === "ok" ? test.exchange : undefined;
  if (!said) return null;
  return (
    <span className="vx-exchange" data-test-exchange="">
      <span>
        {t("account.testExchange.question")} <bdi>{said.question}</bdi>
      </span>{" "}
      <span>
        {t(demo ? "account.testExchange.answerDemo" : "account.testExchange.answer")} <bdi>{said.answer}</bdi>
      </span>
    </span>
  );
}
