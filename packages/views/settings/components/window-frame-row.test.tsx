import { fireEvent, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useWindowStore } from "@multica/core/window";
import { renderWithI18n } from "../../test/i18n";
import { WindowFrameRow } from "./window-frame-row";

vi.mock("../../layout/app-shell-context", () => ({ useAppShell: () => ({ v1Enabled: true }) }));
vi.mock("../../platform/local-directory", () => ({ isDesktopShell: () => true }));

beforeEach(() => useWindowStore.setState({ enabled: true, frame: "standard" }));

describe("window frame setting", () => {
  it("starts on the former frame and switches to Studio", () => {
    expect(useWindowStore.getInitialState().frame).toBe("standard");
    renderWithI18n(<WindowFrameRow />);
    fireEvent.click(screen.getByRole("button", { name: "Studio" }));
    expect(useWindowStore.getState().frame).toBe("studio");
  });

  it("is not offered while the full window is off", () => {
    useWindowStore.setState({ enabled: false });
    renderWithI18n(<WindowFrameRow />);
    expect(screen.queryByRole("button", { name: "Studio" })).toBeNull();
  });
});
