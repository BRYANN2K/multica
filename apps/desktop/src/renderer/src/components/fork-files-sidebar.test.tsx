// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { ForkFilesSidebar } from "./fork-files-sidebar";
import { useForkWorkbenchStore } from "@/stores/fork-workbench-store";
import { useTabStore } from "@/stores/tab-store";

describe("ForkFilesSidebar", () => {
  beforeEach(() => {
    window.desktopAPI = {
      forkWorkbench: {
        listProjects: vi.fn().mockResolvedValue([]),
        resolveProjectSources: vi.fn().mockResolvedValue([]),
        fetchRepo: vi.fn().mockResolvedValue({ ok: true }),
        addProjectDir: vi.fn().mockResolvedValue({ ok: false, cancelled: true }),
        listDir: vi.fn().mockResolvedValue([
          { name: "README.md", relativePath: "README.md", kind: "file", size: 120 },
        ]),
        searchFiles: vi.fn().mockResolvedValue([]),
        readFile: vi.fn().mockResolvedValue({ ok: true, content: "" }),
        listGitRefs: vi.fn().mockResolvedValue({
          ok: true,
          currentBranch: "main",
          defaultBase: "main",
          localBranches: ["main", "dev"],
          remoteBranches: ["origin/main"],
          recentCommits: [],
        }),
        getGitDiff: vi.fn().mockResolvedValue({ ok: true, files: [] }),
        listBurnerPreviews: vi.fn().mockResolvedValue([]),
      },
    } as unknown as typeof window.desktopAPI;

    useTabStore.setState({ activeWorkspaceSlug: "bryann2k" });
    useForkWorkbenchStore.setState({
      filesPanelOpen: false,
      activeMulticaProjectId: "p1",
      activeMulticaProjectTitle: "amontOS Core",
      activeMulticaProjectIcon: null,
      projectSources: [
        {
          name: "amontos-core (Git cache)",
          path: "/tmp/amontos-core.git",
          isGitRepo: true,
          isBare: true,
          branch: "main",
          source: "bare",
        },
      ],
      projectSourcesLoading: false,
      allSources: [],
      showAllSources: false,
      selectedProjectPath: "/tmp/amontos-core.git",
      selectedRef: "",
    });
  });

  it("toggles open -> closed -> open without violating React hook order (#310)", async () => {
    const { container } = render(<ForkFilesSidebar />);
    expect(container.firstChild).toBeNull();

    await act(async () => {
      useForkWorkbenchStore.getState().setFilesPanelOpen(true);
    });

    expect(await screen.findByText("amontOS Core")).toBeTruthy();
    expect(await screen.findByText("README.md")).toBeTruthy();

    await act(async () => {
      useForkWorkbenchStore.getState().setFilesPanelOpen(false);
    });
    expect(container.firstChild).toBeNull();
  });
});
