import { useState } from "react";
import { cleanup, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { StoredAgentLight } from "@multica/core/types";
import { renderWithI18n } from "../test/i18n";
import { SoulLightEditor } from "./soul-light-editor";

const changed = vi.fn();

function Editor({ start = null }: { start?: StoredAgentLight | null }) {
  const [value, setValue] = useState(start);
  return (
    <SoulLightEditor
      name="Ada"
      value={value}
      onChange={(next) => {
        changed(next);
        setValue(next);
      }}
      picture={<button type="button">upload</button>}
    />
  );
}

beforeEach(() => {
  changed.mockClear();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const letters = () => screen.getByRole("textbox", { name: "Letters" });
const button = (name: string) => screen.getByRole("button", { name });

describe("SoulLightEditor", () => {
  it("undoes a stretch of typing in one step", () => {
    renderWithI18n(<Editor />);
    expect(button("Undo")).toBeDisabled();
    fireEvent.change(letters(), { target: { value: "Z" } });
    fireEvent.change(letters(), { target: { value: "Ze" } });
    expect(changed).toHaveBeenLastCalledWith({ letters: "Ze" });
    fireEvent.click(button("Undo"));
    expect(changed).toHaveBeenLastCalledWith(null);
  });

  it("goes back to the name without losing the choice of a picture", () => {
    renderWithI18n(<Editor start={{ letters: "Zed", seed: 3 }} />);
    fireEvent.click(button("Back to the name"));
    expect(changed).toHaveBeenLastCalledWith(null);
    expect(button("Back to the name")).toBeDisabled();
  });

  it("chooses the threads with a radio group", () => {
    renderWithI18n(<Editor />);
    expect(screen.getByRole("radio", { name: "From the name" })).toBeChecked();
    fireEvent.click(screen.getByRole("radio", { name: "Braid" }));
    expect(changed).toHaveBeenLastCalledWith({ weave: 3 });
  });

  it("keeps the light while a picture stands in for it", () => {
    renderWithI18n(<Editor start={{ hue: 200 }} />);
    expect(screen.queryByRole("button", { name: "upload" })).toBeNull();
    fireEvent.click(button("Picture"));
    expect(changed).toHaveBeenLastCalledWith({ hue: 200, picture: true });
    expect(button("upload")).toBeInTheDocument();
    fireEvent.click(button("Light"));
    expect(changed).toHaveBeenLastCalledWith({ hue: 200 });
  });

  it("stops the letters at 24", () => {
    renderWithI18n(<Editor />);
    fireEvent.change(letters(), { target: { value: "a".repeat(40) } });
    expect(changed).toHaveBeenLastCalledWith({ letters: "a".repeat(24) });
  });
});
