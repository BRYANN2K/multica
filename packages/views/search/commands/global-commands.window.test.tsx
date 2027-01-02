import { describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import type { SupportedLocale } from "@multica/core/i18n";
import { I18nProvider } from "@multica/core/i18n/react";
import { RESOURCES } from "../../locales";
import { scoreRow } from "../matching";
import { useGlobalCommands } from "./global-commands";

vi.mock("@multica/core/chat", () => ({
  useChatStore: Object.assign(() => null, { getState: () => ({}), subscribe: () => () => {} }),
}));
vi.mock("@multica/core/config", () => ({
  useConfigStore: (selector: (s: { themeStoreEnabled: boolean }) => unknown) => selector({ themeStoreEnabled: false }),
}));
vi.mock("@multica/core/inbox/mutations", () => ({
  useMarkAllInboxRead: () => ({ mutateAsync: vi.fn() }),
  useArchiveAllReadInbox: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock("@multica/core/navigation", () => ({
  useV1LayoutOverride: () => ({ userId: "me", v1LayoutEnabled: true, canToggleLayout: false, toggleLayout: vi.fn() }),
}));
vi.mock("@multica/core/paths", () => ({
  useCurrentWorkspace: () => ({ id: "ws-1", slug: "acme" }),
  useWorkspacePaths: () => ({ chat: () => "/acme/chat", factory: () => "/acme/factory", agents: () => "/acme/agents", newAgent: () => "/acme/agents/new" }),
}));
vi.mock("@multica/core/permissions", () => ({ useIsGuest: () => false }));
vi.mock("@multica/core/shortcuts", () => ({ useShortcut: () => null }));
vi.mock("../../window/window-host", () => ({ useInWindow: () => true, useInStudio: () => true, useWindowHost: () => null }));
vi.mock("../../chat/floating-chat-visibility", () => ({
  canUseFloatingChatSurface: () => false,
  useCanUseFloatingChatSurface: () => false,
}));
vi.mock("../../navigation", () => ({
  useNavigation: () => ({ pathname: "/acme/issues", searchParams: new URLSearchParams(), push: vi.fn() }),
}));
vi.mock("../palette-context", () => ({ usePalette: () => ({ openHostDialog: vi.fn() }) }));

describe("stopping everything from the palette", () => {
  it.each<[SupportedLocale, string]>([
    ["fr", "tout arr"],
    ["fr", "tout arrêter"],
    ["fr", "stop"],
    ["en", "stop all"],
    ["es", "detener todo"],
  ])("is found in %s by %s", (locale, query) => {
    const { result } = renderHook(() => useGlobalCommands([]), {
      wrapper: ({ children }) => (
        <I18nProvider locale={locale} resources={RESOURCES}>
          {children}
        </I18nProvider>
      ),
    });
    const stopAll = result.current.find((c) => c.id === "stop-all")!;
    expect(scoreRow(stopAll.label, stopAll.keywords ?? [], query)).toBeGreaterThan(0);
  });
});
