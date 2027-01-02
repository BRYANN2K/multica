// @vitest-environment jsdom
/** Starting a task in a studio, whatever its workflow offers and however it is called. */

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@multica/core/api";
import { useStartDraftStore } from "@multica/core/dossier/start-store";
import type { SupportedLocale } from "@multica/core/i18n";
import type { StartingPoint } from "@multica/core/types";
import { getTestResources } from "../test/i18n";
import { FixtureWorkspace } from "../window/task-view/fixture-workspace";
import { fixtureApi, fixtureData } from "../window/task-view/fixtures";
import { DOSSIER_EMPTY, dossierOptions, dossierServer, manyPoints, POINTS } from "./fixtures";
import { StudioStart } from "./studio-start";

const { failed } = vi.hoisted(() => ({ failed: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error: failed, success: vi.fn(), info: vi.fn() } }));
// The real editor is ProseMirror; what is typed reaches the same callbacks.
vi.mock("../editor", async (original) => {
  const { useImperativeHandle, useRef } = await import("react");
  return {
    ...(await original<typeof import("../editor")>()),
    ContentEditor: ({ ref, defaultValue, ariaLabel, onUpdate, onSubmit }: {
      ref?: React.Ref<unknown>; defaultValue?: string; ariaLabel?: string; onUpdate?: (text: string) => void; onSubmit?: () => void;
    }) => {
      const box = useRef<HTMLTextAreaElement>(null);
      useImperativeHandle(ref, () => ({ getMarkdown: () => box.current!.value, focus() {}, uploadFile() {}, hasActiveUploads: () => false }));
      return (
        <textarea
          ref={box}
          aria-label={`editor: ${ariaLabel}`}
          defaultValue={defaultValue}
          onChange={(e) => onUpdate?.(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && e.metaKey && onSubmit?.()}
        />
      );
    },
  };
});

beforeEach(() => useStartDraftStore.setState({ drafts: {} }));
afterEach(() => {
  cleanup();
  failed.mockClear();
});

interface Mounted {
  points?: StartingPoint[];
  locale?: SupportedLocale;
  role?: "owner" | "member" | "guest";
  startKey?: string;
  overrides?: Record<string, (...args: never[]) => unknown>;
}

function mount({ points = POINTS, locale = "en", role = "member", startKey, overrides = {} }: Mounted = {}) {
  const data = fixtureData(dossierOptions(DOSSIER_EMPTY, { startingPoints: points, role }));
  const server = dossierServer(data);
  const onCreated = vi.fn();
  const view = render(
    <FixtureWorkspace api={fixtureApi(data, { ...server.calls, ...overrides })} locale={locale} resources={getTestResources(locale)}>
      <StudioStart workflowId={data.project.workflow_id} startKey={startKey} onCreated={onCreated} />
    </FixtureWorkspace>,
  );
  return { ...view, server, onCreated };
}

const message = () => screen.findByRole("textbox", { name: "editor: First message" });
const type = async (text: string) => fireEvent.change(await message(), { target: { value: text } });
/** The box itself holds words, a model and the send: the rest is in its menu. */
const attach = async (name: string | RegExp) => {
  fireEvent.click(screen.getByRole("button", { name: "Attach" }));
  fireEvent.click(await screen.findByRole("menuitem", { name }));
};
const send = () => screen.getByRole("button", { name: "Create the task" });

describe("the ways to begin", () => {
  it("is a plain message box for a studio without any", async () => {
    const { server, onCreated } = mount({ points: [] });
    await type("Words only");
    expect(screen.queryByRole("heading", { name: "What do we start from?" })).toBeNull();
    fireEvent.click(send());
    await waitFor(() => expect(onCreated).toHaveBeenCalledOnce());
    expect(server.created[0]).toMatchObject({ description: "Words only", status: "talk", auto_title: true });
    expect(server.created[0]).not.toHaveProperty("start");
  });

  it.each([1, 2, 7, 9, 20])("offers all %i of them, by the names the studio gave", async (count) => {
    mount({ points: manyPoints(count), locale: "fr" });
    const cards = within(await screen.findByRole("group"));
    expect(cards.getAllByRole("button").map((b) => b.textContent)).toEqual(manyPoints(count).map((p) => p.name));
  });

  it("asks what the chosen one asks, and begins the task with it", async () => {
    const { server, onCreated } = mount();
    fireEvent.click(await screen.findByRole("button", { name: /A fault/ }));
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    expect(server.created).toHaveLength(0);
    const answer = screen.getByRole("textbox", { name: /How does it happen/ });
    expect(answer.getAttribute("aria-invalid")).toBe("true");
    fireEvent.change(answer, { target: { value: "  Every second time " } });
    fireEvent.click(screen.getByRole("button", { name: "Start" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledOnce());
    expect(server.created[0]).toMatchObject({ start: { key: "fault", answers: { repro: "Every second time" } }, project_id: "project-1" });
  });

  it("takes what the message box holds as the first answer it needs", async () => {
    const points: StartingPoint[] = [{ key: "small", name: "Small", fields: [{ key: "why", label: "Why" }, { key: "what", label: "What", required: true }] }];
    const { server, onCreated } = mount({ points, startKey: "small" });
    await screen.findByRole("textbox", { name: /What/ });
    await type("  Copy the number ");
    fireEvent.click(send());
    await waitFor(() => expect(onCreated).toHaveBeenCalledOnce());
    expect(server.created[0]).toMatchObject({ description: "", start: { key: "small", answers: { what: "Copy the number" } } });
    expect(failed).not.toHaveBeenCalled();
  });

  it("keeps the message beside an answer already given", async () => {
    const points: StartingPoint[] = [{ key: "small", name: "Small", fields: [{ key: "what", label: "What", required: true }] }];
    const { server, onCreated } = mount({ points, startKey: "small" });
    fireEvent.change(await screen.findByRole("textbox", { name: /What/ }), { target: { value: "The number" } });
    await type("And one more thing");
    fireEvent.click(send());
    await waitFor(() => expect(onCreated).toHaveBeenCalledOnce());
    expect(server.created[0]).toMatchObject({ description: "And one more thing", start: { answers: { what: "The number" } } });
  });

  it("loses nothing typed when another answer is still needed", async () => {
    const points: StartingPoint[] = [
      { key: "two", name: "Two", fields: [{ key: "what", label: "What", required: true }, { key: "who", label: "Who", required: true }] },
    ];
    const { server, onCreated } = mount({ points, startKey: "two" });
    const who = await screen.findByRole("textbox", { name: /Who/ });
    await type("Typed once");
    fireEvent.click(send());
    expect(server.created).toHaveLength(0);
    expect(who.getAttribute("aria-invalid")).toBe("true");
    expect(screen.getByRole("textbox", { name: /What/ }).getAttribute("aria-invalid")).toBeNull();
    expect(((await message()) as HTMLTextAreaElement).value).toBe("Typed once");
    fireEvent.change(who, { target: { value: "Ada" } });
    fireEvent.click(send());
    await waitFor(() => expect(onCreated).toHaveBeenCalledOnce());
    expect(server.created[0]).toMatchObject({ start: { answers: { what: "Typed once", who: "Ada" } } });
  });

  it("opens on the one asked for, and lets an audit leave areas out", async () => {
    const { server, onCreated } = mount({ startKey: "look-over" });
    const speed = await screen.findByRole("checkbox", { name: /Speed/ });
    fireEvent.click(speed);
    expect(speed.getAttribute("aria-checked")).toBe("false");
    await type("Before the season");
    fireEvent.click(send());
    await waitFor(() => expect(onCreated).toHaveBeenCalledOnce());
    expect(server.created[0]).toMatchObject({ start: { key: "look-over", areas: ["safety", "code", "use"] } });
  });

  it("begins an audit without a message: what it looks at says enough", async () => {
    const { server, onCreated } = mount({ startKey: "look-over" });
    fireEvent.click(await screen.findByRole("button", { name: "Start" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledOnce());
    expect((server.created[0] as { description: string }).description).toMatch(/^.+: .*Speed/);
  });

  it("does not look at nothing", async () => {
    const { server } = mount({ startKey: "look-over" });
    for (const area of await screen.findAllByRole("checkbox")) fireEvent.click(area);
    await type("x");
    fireEvent.click(send());
    expect(server.created).toHaveLength(0);
    expect(failed).toHaveBeenCalledWith("Choose at least one thing to look at.");
  });

  it("offers nothing to a guest", async () => {
    mount({ role: "guest" });
    expect(await screen.findByText("Guests cannot start a task here.")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});

describe("sending", () => {
  it("makes one task of two clicks in the same moment", async () => {
    const { server, onCreated } = mount();
    await type("Once");
    act(() => {
      send().click();
      send().click();
    });
    await waitFor(() => expect(onCreated).toHaveBeenCalled());
    expect(server.created).toHaveLength(1);
    expect(onCreated).toHaveBeenCalledOnce();
  });

  it("keeps everything after a failure, and tries the same task again", async () => {
    let down = true;
    const keys: unknown[] = [];
    const { server, onCreated } = mount({
      overrides: {
        createIssue: ((input: Record<string, unknown>) => {
          keys.push(input.request_key);
          if (down) throw new ApiError("The server is away", 503, "Unavailable");
          return server.calls.createIssue!(input as never);
        }) as never,
      },
    });
    fireEvent.click(await screen.findByRole("button", { name: /A request/ }));
    fireEvent.change(screen.getByRole("textbox", { name: /How much/ }), { target: { value: "Two days" } });
    await type("Kept words");
    fireEvent.click(send());
    await waitFor(() => expect(failed).toHaveBeenCalledWith("The task was not created. What you wrote is kept.", expect.anything()));
    expect(onCreated).not.toHaveBeenCalled();
    expect(((await message()) as HTMLTextAreaElement).value).toBe("Kept words");
    expect((screen.getByRole("textbox", { name: /How much/ }) as HTMLInputElement).value).toBe("Two days");
    down = false;
    fireEvent.click(send());
    await waitFor(() => expect(onCreated).toHaveBeenCalledOnce());
    expect(keys[1]).toBe(keys[0]);
    expect(useStartDraftStore.getState().drafts).toEqual({});
  });

  it("finds the words again after leaving the screen", async () => {
    const first = mount();
    await type("Half a sentence");
    first.unmount();
    mount();
    expect(((await message()) as HTMLTextAreaElement).value).toBe("Half a sentence");
  });

  it("carries the outside issues, and refuses what is no web address", async () => {
    const { server, onCreated } = mount();
    await type("See these");
    await attach("Link an issue from another tool");
    const link = screen.getByRole("textbox", { name: "Link an issue from another tool" });
    fireEvent.change(link, { target: { value: "javascript:alert(1)" } });
    fireEvent.keyDown(link, { key: "Enter" });
    expect(screen.getByRole("alert").textContent).toBe("This is not a web address.");
    fireEvent.change(link, { target: { value: "https://example.com/ABC-212" } });
    fireEvent.keyDown(link, { key: "Enter" });
    expect(screen.getByRole("list", { name: "Linked issues" }).textContent).toContain("example.com/ABC-212");
    fireEvent.click(send());
    await waitFor(() => expect(onCreated).toHaveBeenCalledOnce());
    expect(server.created[0]!.description).toBe("See these\n\n- https://example.com/ABC-212");
  });

  it("says who takes it only once somebody is chosen", async () => {
    mount();
    await message();
    expect(screen.getByRole("button", { name: "Attach" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Link an issue from another tool" })).toBeNull();
    await attach(/Who takes it|Choose who takes it/);
    expect(await screen.findByRole("button", { name: /Unassigned|No assignee/ })).toBeTruthy();
  });

  it("names the model of the next step where writing the task is the whole first one", async () => {
    const setting = { provider: "claude", model: "atlas", thinking_level: "" };
    const { server, onCreated } = mount({ points: [{ key: "quick", name: "Quick", fields: [{ key: "what", label: "What" }], first_step_done: true }], startKey: "quick" });
    fireEvent.change(await screen.findByRole("textbox", { name: /What/ }), { target: { value: "A word" } });
    const [draftKey] = Object.keys(useStartDraftStore.getState().drafts);
    act(() => useStartDraftStore.getState().edit(draftKey!, { model: { stepKey: "talk", setting } }));
    fireEvent.click(send());
    await waitFor(() => expect(onCreated).toHaveBeenCalledOnce());
    // Chosen for a step this task does not run.
    expect((server.created[0] as { start: object }).start).not.toHaveProperty("model_settings");
  });

  it("is done from the keyboard", async () => {
    const { onCreated } = mount();
    await type("Typed");
    fireEvent.keyDown(await message(), { key: "Enter", metaKey: true });
    await waitFor(() => expect(onCreated).toHaveBeenCalledOnce());
  });

  it("begins with the model chosen for its first step, and with none chosen says nothing", async () => {
    const setting = { provider: "claude", model: "atlas", thinking_level: "" };
    const { server, onCreated } = mount();
    await type("Typed");
    const [draftKey] = Object.keys(useStartDraftStore.getState().drafts);
    act(() => useStartDraftStore.getState().edit(draftKey!, { model: { stepKey: "talk", setting } }));
    fireEvent.click(send());
    await waitFor(() => expect(onCreated).toHaveBeenCalledOnce());
    expect(server.created[0]).toMatchObject({ start: { model_settings: { talk: setting } } });
    await type("Another");
    fireEvent.click(send());
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(2));
    expect(server.created[1]).not.toHaveProperty("start");
  });
});
