"use client";

/** The marks of a dossier's lines in the reader's words, as its own view says them, for a page that shows the description as text. */

import { useCallback, useMemo } from "react";
import { isDossier, withReadMarks, type LineMark } from "@multica/core/dossier";
import { useT } from "../i18n";

const NAME = "\u0001";
const TEXT = "\u0002";

export function useMarkWords(): (mark: LineMark) => string {
  const { t } = useT("dossier");
  return useCallback(
    (mark) => {
      if (mark.type === "state") return t(($) => $.part[mark.value]);
      if (mark.type === "source") return t(($) => $.source[mark.value]);
      const answer = mark.type === "answer" || mark.type === "answer_says";
      const sentence = t(($) => (answer ? $.objection.answer : $.objection.by), { name: NAME, text: TEXT });
      const [before = "", after = ""] = sentence.split(NAME);
      if (mark.type === "answer_says" || mark.type === "objection_says") return after.split(TEXT)[0]!;
      return mark.type === "objection" && mark.settled ? `${t(($) => $.objection.settled, { count: 1 })} · ${before}` : before;
    },
    [t],
  );
}

/** The description of a task as it is read: a dossier's marks in words, any other text as it is. */
export function useReadDescription(markdown: string): string {
  const words = useMarkWords();
  return useMemo(
    () => (isDossier(markdown) ? withReadMarks(markdown, (mark) => (mark.type === "state" || mark.type === "source" ? `**${words(mark)}**` : words(mark))) : markdown),
    [markdown, words],
  );
}
