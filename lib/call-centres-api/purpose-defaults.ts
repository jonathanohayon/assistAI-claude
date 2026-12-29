// The objective and success rule to start from for each purpose of a call,
// in each language, copied word for word from the call-centres app, which
// owns them. Both sides test the same fingerprint
// (scripts/tests/call-centres-agent.test.ts): a changed text goes live here
// first. "other" has none: its owner writes both.

import type { CallPurpose, Language } from "./agent-input";

export const PURPOSE_DEFAULTS: Record<Language, Record<CallPurpose, { objective: string; successRule: string }>> = {
  fr: {
    sell_or_qualify: {
      objective: "Présenter notre offre à la personne et voir si elle correspond à ce que nous recherchons.",
      successRule: "L’appel est réussi quand la personne a répondu aux questions et se dit intéressée.",
    },
    confirm_or_remind: {
      objective:
        "Rappeler à la personne ce qui est prévu et lui demander si elle confirme. Noter sa réponse. Ne rien promettre sur un changement de date.",
      successRule: "L’appel est réussi quand la personne a donné une réponse claire\u00a0: elle confirme, ou elle demande à déplacer.",
    },
    survey: {
      objective: "Poser à la personne les questions de l’enquête et noter ses réponses, sans chercher à la convaincre de quoi que ce soit.",
      successRule: "L’appel est réussi quand la personne a répondu à toutes les questions.",
    },
    other: { objective: "", successRule: "" },
  },
  en: {
    sell_or_qualify: {
      objective: "Present our offer to the person and find out whether they match what we are looking for.",
      successRule: "The call is a success when the person has answered the questions and says they are interested.",
    },
    confirm_or_remind: {
      objective:
        "Remind the person of what is planned and ask whether they confirm. Note their answer. Promise nothing about a change of date.",
      successRule: "The call is a success when the person has given a clear answer: they confirm, or they ask to move it.",
    },
    survey: {
      objective: "Ask the person the survey questions and note their answers, without trying to convince them of anything.",
      successRule: "The call is a success when the person has answered every question.",
    },
    other: { objective: "", successRule: "" },
  },
};
