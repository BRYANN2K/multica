import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { renderWithI18n } from "../test/i18n";
import { LoadError } from "./load-error";

afterEach(cleanup);

it("says what failed, tries again, and keeps the way out", () => {
  const retry = vi.fn();
  renderWithI18n(<LoadError title="Couldn't load this" onRetry={retry} back={<a href="/list">Back</a>} />);
  expect(screen.getByRole("alert").textContent).toContain("Couldn't load this");
  expect(screen.getByRole("link", { name: "Back" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button"));
  expect(retry).toHaveBeenCalledOnce();
});

it("waits for the answer before trying again", () => {
  renderWithI18n(<LoadError title="Couldn't load this" onRetry={vi.fn()} isRetrying />);
  expect(screen.getByRole("button")).toHaveProperty("disabled", true);
});
