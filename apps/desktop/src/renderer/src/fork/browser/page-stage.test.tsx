import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { I18nProvider } from "@multica/core/i18n/react";
import { RESOURCES } from "@multica/views/locales";
import { fitScale, PageStage } from "./page-stage";

describe("fitScale", () => {
  it("shrinks a page that would stick out, on either side", () => {
    expect(fitScale([1280, 800], { width: 672, height: 900 })).toBe(0.5);
    expect(fitScale([390, 844], { width: 1200, height: 454 })).toBe(0.5);
  });
  it("never makes a page larger, and leaves one that fills the tab alone", () => {
    expect(fitScale([390, 844], { width: 2000, height: 2000 })).toBe(1);
    expect(fitScale(null, { width: 300, height: 300 })).toBe(1);
    expect(fitScale([1280, 800], { width: 0, height: 0 })).toBe(1);
  });
});

describe("PageStage", () => {
  const stage = (held: boolean | null) => (
    <I18nProvider locale="en" resources={RESOURCES}>
    <PageStage
      size={null}
      driver={held === null ? null : { name: "Skippy", held }}
      pointer={{ x: 40, y: 60, pressed: false }}
    >
      <p>page</p>
    </PageStage>
    </I18nProvider>
  );
  it("shows whose hand is on the page, until a person takes it", () => {
    const { rerender } = render(stage(false));
    expect(screen.getByText("Skippy")).toBeInTheDocument();
    expect(screen.getByTitle(/Take over to use it yourself/)).toBeInTheDocument();
    rerender(stage(true));
    expect(screen.queryByText("Skippy")).toBeNull();
    rerender(stage(null));
    expect(screen.queryByTitle(/Take over/)).toBeNull();
    expect(screen.getByText("page")).toBeInTheDocument();
  });
});
