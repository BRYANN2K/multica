import { cleanup, render, screen } from "@testing-library/react";
import { I18nProvider } from "@multica/core/i18n/react";
import { afterEach, describe, expect, it } from "vitest";
import common from "@multica/views/locales/en/common.json";
import settings from "@multica/views/locales/en/settings.json";
import { SkippedTools, whySkipped } from "./skipped-tools";

afterEach(cleanup);

const mount = (tools?: Record<string, string>) =>
  render(
    <I18nProvider locale="en" resources={{ en: { common, settings } }}>
      <SkippedTools tools={tools} />
    </I18nProvider>,
  );

describe("the tools that cannot be used", () => {
  it("says which and why, with the service's own words", () => {
    mount({ vibe: "/bin/vibe-acp links to /tools/vibe-acp, which no longer exists", droid: "droid version 0.2 is below minimum required 1.8" });
    expect(screen.getByText("Mistral Vibe")).toBeInTheDocument();
    expect(screen.getByText(settings.sections.skipped_tools.gone)).toBeInTheDocument();
    expect(screen.getByText(settings.sections.skipped_tools.too_old)).toBeInTheDocument();
    expect(screen.getByText(/links to \/tools\/vibe-acp/)).toBeInTheDocument();
  });

  it("is not there when every tool works", () => {
    expect(mount({}).container).toBeEmptyDOMElement();
    expect(mount(undefined).container).toBeEmptyDOMElement();
  });

  it("reads anything else as a tool that does not start", () => {
    expect(whySkipped("version probe timed out")).toBe("no_start");
  });
});
