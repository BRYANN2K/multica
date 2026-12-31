import { lazy } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { HostNavBadge } from "./host-nav-badge";

describe("HostNavBadge", () => {
  it("leaves the rest of the screen when the badge's chunk does not load", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const Gone = lazy(() => Promise.reject(new TypeError("Failed to fetch dynamically imported module")));
    render(
      <p>
        Tickets
        <HostNavBadge Badge={Gone} />
      </p>,
    );
    await waitFor(() => expect(logged).toHaveBeenCalled());
    expect(screen.getByText("Tickets")).toBeInTheDocument();
    logged.mockRestore();
  });
});
