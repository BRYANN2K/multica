import { cleanup, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { I18nProvider } from "@multica/core/i18n/react";
import type { SupportedLocale } from "@multica/core/i18n";
import type { TimelineEntry } from "@multica/core/types";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { getTestResources } from "../../test/i18n";
import { useLocalizedNotices } from "./notice-text";

afterEach(cleanup);

const entry = (notice: TimelineEntry["notice"]): TimelineEntry => ({
  type: "comment",
  id: "c1",
  actor_type: "system",
  actor_id: "",
  created_at: "2026-01-01T00:00:00Z",
  content: "English text",
  notice,
});

function read(entries: TimelineEntry[], locale: SupportedLocale = "en") {
  const client = new QueryClient();
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>
      <I18nProvider locale={locale} resources={getTestResources(locale)}>
        {children}
      </I18nProvider>
    </QueryClientProvider>
  );
  return renderHook(() => useLocalizedNotices(entries), { wrapper }).result.current;
}

describe("useLocalizedNotices", () => {
  it("words a known notice in the reader's language and keeps the content", () => {
    const [out] = read(
      [entry({ code: "returns_held", values: { step: "in_progress", step_name: "in progress", returns: 2, max_returns: 1 } })],
      "fr",
    );
    expect(out!.notice_text).toContain("Cette tâche est revenue 2 fois");
    expect(out!.notice_text).not.toContain("in_progress");
    expect(out!.content).toBe("English text");
  });

  it("says who a task merged too early waits for, in every language", () => {
    const values = { step: "review", step_name: "Cross review", pull_requests: "#41", person_name: "Sam" };
    for (const locale of ["en", "es", "fr", "ja", "ko", "pt-BR", "ru", "zh-Hans", "zh-Hant"] as const) {
      const [named, unnamed] = read(
        [entry({ code: "merged_before_person", values }), entry({ code: "merged_before_person", values: { ...values, person_name: "" } })],
        locale,
      );
      for (const part of ["#41", "Cross review", "Sam"]) expect(named!.notice_text, locale).toContain(part);
      expect(named!.notice_text, locale).not.toMatch(/\{\{|merged_before_person/);
      expect(unnamed!.notice_text, locale).not.toMatch(/Sam|\{\{|a_person/);
    }
  });

  it("names a step as the workflow of the task does, before its status", () => {
    const [out] = read([entry({ code: "run_not_started", values: { step: "todo", step_name: "Raw note", step_own_name: "Raw note" } })], "fr");
    expect(out!.notice_text).toContain("Raw note");
  });

  it("falls back to the stored names when the workspace has none", () => {
    const [out] = read([
      entry({
        code: "checks_failed",
        values: {
          step: "gone",
          step_name: "Old step",
          target: "",
          pull_requests: [{ label: "#1", url: "https://example.com/1", checks: ["unit"], more: 2 }],
        },
      }),
    ]);
    expect(out!.notice_text).toContain("- [#1](https://example.com/1): unit and 2 more");
    expect(out!.notice_text).toContain("stays on “Old step”");
    const [agent] = read([entry({ code: "runtime_reinstall", values: { agent_id: "a1", agent_name: "Ada" } })]);
    expect(agent!.notice_text).toContain("Ada could not start");
  });

  it("leaves an unknown code and a plain comment as they are", () => {
    const entries = [entry(null), { ...entry({ code: "from_the_future" }), id: "c2" }];
    expect(read(entries).map((e) => e.notice_text)).toEqual([undefined, undefined]);
  });
});
