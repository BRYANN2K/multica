// @vitest-environment jsdom
/** The dossier in the centre: read, written by several at once, chosen from, passed on. */

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@multica/core/api";
import { parseDiagram, parseDossier, parseFindings, parseOptions } from "@multica/core/dossier";
import { useDossierFocus } from "@multica/core/dossier/focus-store";
import { useDossierSectionStore } from "@multica/core/dossier/section-store";
import { useWorkspaceId } from "@multica/core/hooks";
import type { DesignCanvasHost } from "../platform";
import type { SupportedLocale } from "@multica/core/i18n";
import { issueDetailOptions } from "@multica/core/issues/queries";
import { useSendBackStore } from "@multica/core/panel";
import { getTestResources } from "../test/i18n";
import { FixtureWorkspace } from "../window/task-view/fixture-workspace";
import { fixtureApi, fixtureData, type FixtureOptions } from "../window/task-view/fixtures";
import { StepActions } from "../window/studio-task/step-actions";
import { TaskCentre } from "../window/task-view/task-view";
import { DOSSIER_AUDIT, DOSSIER_BEGUN, DOSSIER_CONTESTED, DOSSIER_EMPTY, DOSSIER_READY, branchingDiagram, dossierOptions, dossierServer, longDossier } from "./fixtures";

const { failed, done } = vi.hoisted(() => ({ failed: vi.fn(), done: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error: failed, success: done, info: vi.fn() } }));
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
    ReadonlyContent: ({ content }: { content: string }) => <div>{content}</div>,
  };
});

beforeEach(() => {
  useDossierSectionStore.setState({ drafts: {}, seen: {} });
  useDossierFocus.setState({ picked: {} });
});
afterEach(() => {
  cleanup();
  failed.mockClear();
  done.mockClear();
});

interface Mounted {
  more?: Partial<FixtureOptions>;
  overrides?: Record<string, (...args: never[]) => unknown>;
  locale?: SupportedLocale;
  look?: string;
  canvas?: DesignCanvasHost;
  /** The header that decides in place of the centre. */
  header?: boolean;
}

function mount(description: string, { more, overrides = {}, locale = "en", look, canvas, header = false }: Mounted = {}) {
  const data = fixtureData(dossierOptions(description, more));
  const server = dossierServer(data);
  let reread = () => {};
  function Live() {
    const qc = useQueryClient();
    reread = () => void qc.invalidateQueries();
    const { data: issue } = useQuery(issueDetailOptions(useWorkspaceId(), "issue-1"));
    return (
      <>
        {header && issue && <header aria-label="Header"><StepActions issue={issue} /></header>}
        <TaskCentre issueId="issue-1" lookedAt={look ?? null} onLook={() => {}} sheet={false} onSheetChange={() => {}} actionsElsewhere={header} />
      </>
    );
  }
  const view = render(
    <FixtureWorkspace api={fixtureApi(data, { ...server.calls, ...overrides })} locale={locale} resources={getTestResources(locale)} designCanvasHost={canvas}>
      <Live />
    </FixtureWorkspace>,
  );
  const section = (key: string) => parseDossier(data.issue.description).sections.find((s) => s.key === key)!.body;
  return {
    ...view,
    data,
    server,
    section,
    /** As the live connection tells it. */
    arrive: async (key: string, body: string, by?: { type: string; id: string }) => {
      server.write(key, body, by);
      await act(async () => reread());
    },
  };
}

const card = (name: string) => screen.findByRole("region", { name });
const AGENT = { type: "agent", id: "agent-1" };

describe("reading a dossier", () => {
  it("shows each part, what is empty and what is to settle", async () => {
    mount(DOSSIER_BEGUN, { more: { metadata: { dossier_start: "request" } } });
    expect((await card("Criteria")).textContent).toContain("3 criteria");
    expect((await card("Ways to compare")).textContent).toContain("To settle");
    const empty = await card("Not checked");
    expect(empty.textContent).toContain("Empty");
    expect(empty.textContent).toContain("What nobody looked at.");
    expect(screen.queryByText(/\{#/)).toBeNull();
  });

  it("shows sources as somebody else's words, opened outside", async () => {
    mount(DOSSIER_BEGUN);
    const link = within(await card("Already there")).getByRole("link", { name: /How others chain visits/ });
    expect(link.getAttribute("href")).toBe("https://example.org/articles/chained-visits");
    expect(link.getAttribute("rel")).toContain("noopener");
    expect(link.textContent).toContain("example.org");
  });

  it("is read by a guest, who can change nothing", async () => {
    mount(DOSSIER_READY, { more: { role: "guest" } });
    await card("Criteria");
    expect(screen.queryByRole("button", { name: /^Edit / })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Pass on/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Choose/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Write" })).toBeNull();
  });

  it("still shows the whole text on a server that knows no sections", async () => {
    mount(DOSSIER_BEGUN, {
      overrides: {
        getIssueDossier: () => ({ supported: false, revision: 0, start_key: null, areas: [], preamble: "", sections: [] }),
      },
    });
    expect((await card("Criteria")).textContent).toContain("AC-2");
    expect(screen.queryByRole("button", { name: /^Edit / })).toBeNull();
  });

  it("says that it cannot be read, and reads it again", async () => {
    let down = true;
    const { server } = mount(DOSSIER_BEGUN, {
      overrides: {
        getIssueDossier: () => {
          if (down) throw new ApiError("no", 400, "Bad");
          return server.calls.getIssueDossier!();
        },
      },
    });
    const again = await screen.findByRole("button", { name: /again|retry/i });
    down = false;
    fireEvent.click(again);
    expect(await card("Criteria")).toBeTruthy();
  });

  it("holds a very long one", async () => {
    mount(longDossier(40));
    await card("Part 39");
    expect(screen.getAllByRole("region", { name: /^Part / })).toHaveLength(40);
  });

  it("takes a picked part into the chat, from the keyboard too", async () => {
    mount(DOSSIER_BEGUN);
    const title = within(await card("Criteria")).getByRole("button", { name: "Criteria" });
    title.focus();
    expect(document.activeElement).toBe(title);
    fireEvent.click(title);
    expect(useDossierFocus.getState().picked["issue-1"]).toBe("criteria");
    expect(title.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(title);
    expect(useDossierFocus.getState().picked["issue-1"]).toBeNull();
  });
});

describe("writing at the same time", () => {
  const open = async (name: string) => {
    fireEvent.click(within(await card(name)).getByRole("button", { name: new RegExp(`^(Edit ${name}|Write)$`) }));
    return screen.findByRole("textbox", { name: `editor: ${name}` });
  };

  it("saves one part, and touches no other", async () => {
    const { section } = mount(DOSSIER_BEGUN);
    const before = section("criteria");
    fireEvent.change(await open("Appetite"), { target: { value: "One day" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(section("appetite")).toBe("One day"));
    expect(section("criteria")).toBe(before);
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "editor: Appetite" })).toBeNull());
    expect(useDossierSectionStore.getState().drafts).toEqual({});
  });

  it("goes on typing while an agent writes another part", async () => {
    const { arrive } = mount(DOSSIER_BEGUN);
    const box = await open("Appetite");
    fireEvent.change(box, { target: { value: "My words" } });
    await arrive("pitch", "New pitch", AGENT);
    await waitFor(async () => expect((await card("Pitch")).textContent).toContain("New pitch"));
    expect((await card("Pitch")).textContent).toContain("Just changed");
    expect((screen.getByRole("textbox", { name: "editor: Appetite" }) as HTMLTextAreaElement).value).toBe("My words");
  });

  it("shows both texts when the same part moved, and loses neither", async () => {
    const { arrive, section } = mount(DOSSIER_BEGUN);
    fireEvent.change(await open("Appetite"), { target: { value: "Mine" } });
    await arrive("appetite", "Theirs", AGENT);
    expect(await screen.findByText(/Ada changed this part/)).toBeTruthy();
    expect(section("appetite")).toBe("Theirs");
    fireEvent.click(screen.getByRole("button", { name: "Keep both and go on writing" }));
    const box = await screen.findByRole("textbox", { name: "editor: Appetite" });
    expect((box as HTMLTextAreaElement).value).toBe("Theirs\n\nMine");
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(section("appetite")).toBe("Theirs\n\nMine"));
  });

  it("learns it from the refusal when the news had not come yet", async () => {
    const { server, section } = mount(DOSSIER_BEGUN);
    fireEvent.change(await open("Appetite"), { target: { value: "Mine" } });
    server.write("appetite", "Theirs", { type: "agent", id: "agent-1" });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    fireEvent.click(await screen.findByRole("button", { name: "Replace it with mine" }));
    await waitFor(() => expect(section("appetite")).toBe("Mine"));
  });

  it("keeps what was typed when the save fails, and when the screen is left", async () => {
    const view = mount(DOSSIER_BEGUN, {
      overrides: { writeDossierSection: () => { throw new ApiError("away", 503, "Unavailable"); } },
    });
    fireEvent.change(await open("Appetite"), { target: { value: "Kept" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(failed).toHaveBeenCalledWith("Not saved. Your text is kept.", expect.anything()));
    expect((screen.getByRole("textbox", { name: "editor: Appetite" }) as HTMLTextAreaElement).value).toBe("Kept");
    view.unmount();
    mount(DOSSIER_BEGUN);
    fireEvent.click(within(await card("Appetite")).getByRole("button", { name: "Unsaved text" }));
    expect((await screen.findByRole("textbox", { name: "editor: Appetite" }) as HTMLTextAreaElement).value).toBe("Kept");
  });

  it("puts an earlier version back", async () => {
    const { section } = mount(DOSSIER_BEGUN);
    fireEvent.click(within(await card("Pitch")).getByRole("button", { name: "Earlier versions of Pitch" }));
    const dialog = await screen.findByRole("dialog");
    const versions = await within(dialog).findAllByRole("button", { name: /Sam|Ada/ });
    fireEvent.click(versions[1]!);
    fireEvent.click(await within(dialog).findByRole("button", { name: "Put this version back" }));
    await waitFor(() => expect(section("pitch")).not.toContain("The confirmed order offers"));
  });
});

describe("options side by side", () => {
  it("records the one chosen with its reason, even when a text changed meanwhile", async () => {
    const { section, server } = mount(DOSSIER_BEGUN);
    const option = within(await card("Ways to compare")).getByRole("article", { name: "A question when confirming" });
    fireEvent.click(within(option).getByRole("button", { name: "Choose this one" }));
    const confirm = within(option).getByRole("button", { name: "Choose" }) as HTMLButtonElement;
    expect(confirm.disabled).toBe(true);
    fireEvent.change(within(option).getByRole("textbox"), { target: { value: "Nobody forgets it" } });
    server.write("options", `An intro added.\n\n${section("options")}`);
    fireEvent.click(confirm);
    await waitFor(() => {
      const { intro, options } = parseOptions(section("options"));
      expect(intro).toBe("An intro added.");
      expect(options.map((o) => [o.title, o.chosen, o.reason])).toEqual([
        ["A button on the banner", false, ""],
        ["A question when confirming", true, "Nobody forgets it"],
      ]);
    });
  });
});

describe("the decision at the end", () => {
  const studio = (name: string) => screen.findByRole("checkbox", { name });
  const passOn = () => screen.getByRole("button", { name: /^Pass on/ }) as HTMLButtonElement;

  it("takes the screens of the design canvas along", async () => {
    const url = "https://canvas.example.com/c/demo_1";
    const calls: unknown[] = [];
    const frame = (id: string, name: string, category: "approved" | "review") => ({
      id, canvasId: "demo_1", name, width: 10, height: 10, updatedAt: 1, approval: { status: "needs_review", statusId: category, category },
    });
    const overview = { id: "demo_1", name: "Katalog", role: "edit", frames: [frame("fr_1", "Eins", "approved"), frame("fr_2", "Zwei", "review")], frameStatuses: [] };
    mount(`${DOSSIER_READY}\n\n${url}?frame=fr_1 ${url}?frame=fr_2`, {
      more: { canvasUrl: url },
      canvas: { readCanvasFrames: async () => ({ ok: true, overview }) } as unknown as DesignCanvasHost,
      overrides: { passIssue: (async (_id: string, input: unknown) => (calls.push(input), Promise.reject(new Error("no")))) as never },
    });
    await studio("Deliver");
    await waitFor(() => expect(screen.getByLabelText("What leaves").textContent).toContain("Zwei: not approved"));
    expect(screen.getByLabelText("What leaves").textContent).toContain("Eins");
    act(() => passOn().click());
    await waitFor(() => expect(calls).toHaveLength(1));
    const { contract } = calls[0] as { contract: { links: unknown[]; not_checked: string[] } };
    expect(contract.links).toContainEqual({ label: "Eins", url: `${url}?frame=fr_1` });
    expect(contract.not_checked).toContain("Zwei: not approved");
  });

  it("says so when the linked screens could not be read", async () => {
    const url = "https://canvas.example.com/c/demo_1";
    mount(`${DOSSIER_READY}\n\n${url}?frame=fr_1`, {
      more: { canvasUrl: url },
      canvas: { readCanvasFrames: async () => ({ ok: false, kind: "signed-out" }) } as unknown as DesignCanvasHost,
    });
    await studio("Deliver");
    await waitFor(() => expect(screen.getByLabelText("What leaves").textContent).toContain("could not be read"));
  });

  it("says what leaves, then makes one linked task of two clicks", async () => {
    const calls: unknown[] = [];
    const { server } = mount(DOSSIER_READY, {
      overrides: {
        passIssue: ((id: string, input: unknown) => {
          calls.push(input);
          return server.calls.passIssue!(id as never, input as never);
        }) as never,
      },
    });
    await studio("Deliver");
    const leaves = screen.getByLabelText("What leaves").textContent;
    expect(leaves).toContain("AC-1");
    expect(leaves).toContain("Two days, no more");
    expect(leaves).toContain("Several follow-ups at once");
    expect(leaves).toContain("without network");
    act(() => {
      passOn().click();
      passOn().click();
    });
    const link = await screen.findByRole("link", { name: "ABC-90" });
    expect(link.getAttribute("href")).toContain("ABC-90");
    expect(passOn()).toMatchObject({ disabled: true, textContent: "Pass on" });
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({
      workflow_id: "wf-st-d",
      contract: { criteria: [{ number: "AC-1" }, { number: "AC-2" }, { number: "AC-3" }], not_checked: ["The same move from a phone without network"] },
    });
  });

  it("goes to several studios, and a refusal by one stops no other", async () => {
    const { server } = mount(DOSSIER_READY, {
      overrides: {
        passIssue: ((id: string, input: { workflow_id: string }) => {
          if (input.workflow_id === "wf-st-a") throw new ApiError("This studio is closed", 422, "No");
          return server.calls.passIssue!(id as never, input as never);
        }) as never,
      },
    });
    fireEvent.click(await studio("Explore"));
    fireEvent.click(await studio("Compose"));
    expect(passOn().textContent).toContain("3");
    fireEvent.click(passOn());
    expect((await screen.findByRole("alert")).textContent).toContain("This studio is closed");
    await waitFor(() => expect(server.links.map((l) => (l.to_studio as { workflow_id: string }).workflow_id)).toEqual(["wf-st-b", "wf-st-d"]));
    // Only the one refused is left to try again.
    expect(passOn().textContent).toContain("Explore");
  });

  it("offers no studio outside a pipeline, and none an older server cannot reach", async () => {
    mount(DOSSIER_READY, { more: { pipeline: false } });
    expect(await screen.findByText(/in no pipeline/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Pass on/ })).toBeNull();
    cleanup();
    mount(DOSSIER_READY, { overrides: { getIssueHandoffs: () => ({ supported: false, came_from: [], came_out: [] }) } });
    expect(await screen.findByText(/Update the server/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Pass on/ })).toBeNull();
  });

  it("sets the task aside, drops it or asks for more work, where its workflow has the step", async () => {
    const steps = [
      { key: "backlog", name: "Shelf", category: "unstarted" },
      { key: "think", name: "Think" },
      { key: "say", name: "Say", view: "dossier", back: "think" },
      { key: "dropped", name: "Dropped", category: "closed" },
    ];
    const at = { steps, status: "say", pipeline: false };
    const first = mount(DOSSIER_READY, { more: at });
    fireEvent.click(await screen.findByRole("button", { name: "Back to Think" }));
    expect(useSendBackStore.getState().target).toMatchObject({ issueId: "issue-1", status: "think" });
    fireEvent.click(screen.getByRole("button", { name: "Set aside" }));
    await waitFor(() => expect(first.data.issue.status).toBe("backlog"));
    cleanup();
    const second = mount(DOSSIER_READY, { more: at });
    fireEvent.click(await screen.findByRole("button", { name: "Drop it" }));
    await waitFor(() => expect(second.data.issue.status).toBe("dropped"));
    cleanup();
    mount(DOSSIER_READY, { more: { pipeline: false } });
    await screen.findByText(/in no pipeline/);
    expect(screen.queryByRole("button", { name: /^(Drop it|Set aside|Back to)/ })).toBeNull();
  });

  it("speaks the reader's language around names that stay as they are", async () => {
    mount(DOSSIER_READY, { locale: "fr" });
    await studio("Deliver");
    expect(screen.queryByText("What leaves")).toBeNull();
    expect(screen.getByRole("button", { name: /Deliver/ })).toBeTruthy();
  });
});

describe("the code read and the diagram", () => {
  it("says what each file is, and counts the ones read", async () => {
    mount(DOSSIER_READY);
    const code = within(await card("Code read"));
    expect(code.getByText("4 files read")).toBeTruthy();
    const rows = code.getAllByRole("listitem").map((r) => r.textContent);
    expect(rows[0]).toContain("core/order.go");
    expect(rows[3]).toContain("To change");
    expect((await card("Code read")).className).not.toContain("col-span-2");
    expect((await card("How it goes")).className).toContain("col-span-2");
  });

  it("reads the boxes in order, with what leads where", async () => {
    mount(DOSSIER_READY, { locale: "fr" });
    const flow = await card("How it goes");
    const boxes = within(flow).getAllByRole("listitem");
    expect(boxes).toHaveLength(8);
    expect(boxes[3]!.textContent).toContain("Mène à Create the next one");
    expect(boxes[4]!.dataset.state).toBe("create");
    expect(boxes[4]!.textContent).toContain("À créer");
    expect(flow.querySelectorAll("[data-slot=diagram-arrow]")).toHaveLength(7);
    expect(flow.textContent).toContain("Proposition");
  });

  it.each([1, 2, 30])("draws %i boxes and loses no link", async (count) => {
    mount(branchingDiagram(count));
    const flow = await card("Every road");
    const body = parseDossier(branchingDiagram(count)).sections[0]!.body;
    const links = parseDiagram(body).flatMap((b, i) => b.to.map((to) => [i, to]));
    const boxes = within(flow).getAllByRole("listitem");
    expect(boxes).toHaveLength(count);
    const shown = boxes.map((box) => (box.querySelector("[data-slot=diagram-arrow]") ? 1 : 0) + within(box).queryAllByRole("button").length);
    links.forEach(([from]) => expect(shown[from!]).toBeGreaterThan(0));
    if (count === 30) {
      const go = within(boxes[3]!).getByRole("button", { name: "Go to Step 8" });
      go.focus();
      fireEvent.click(go);
      expect(document.activeElement).toBe(boxes[7]);
    }
  });

  it("shows the text of one that cannot be read", async () => {
    mount("## Flow {#flow .diagram}\n\n```\na\n```");
    expect((await card("Flow")).querySelector("ol")).toBeNull();
  });
});

describe("an audit", () => {
  const start = { metadata: { dossier_start: "look-over" } };

  it("sorts what it found, and shows what holds and what was not seen", async () => {
    mount(DOSSIER_AUDIT, { more: start });
    const rows = within(await card("Findings")).getAllByRole("listitem").map((r) => r.textContent);
    expect(rows[0]).toContain("A former member");
    expect(rows[0]).toContain("core/links.go:40");
    expect(rows[3]).toContain("Two buttons");
    expect((await card("What holds")).textContent).toContain("3 items");
    expect((await card("Not looked at")).textContent).toContain("The payment provider");
  });

  it("makes the kept ones linked tasks in one act, each in its studio, once", async () => {
    const calls: { key: string; workflow_id: string }[][] = [];
    const { server, section } = mount(DOSSIER_AUDIT, {
      more: start,
      overrides: {
        createIssueFindings: ((id: string, input: { findings: never[] }) => {
          calls.push(input.findings);
          return server.calls.createIssueFindings!(id as never, input as never);
        }) as never,
      },
    });
    const findings = within(await card("Findings"));
    const create = () => findings.getByRole("button", { name: /^Create/ }) as HTMLButtonElement;
    // One has no studio yet: it is chosen, or dropped.
    expect(create().disabled).toBe(true);
    fireEvent.click(findings.getByRole("checkbox", { name: "Keep: Two buttons have the same name" }));
    await waitFor(() => expect(parseFindings(section("findings")).find((f) => f.id === "F3")!.kept).toBe(false));
    await waitFor(() => expect(create().disabled).toBe(false));
    expect(server.links).toHaveLength(0);
    fireEvent.click(create());
    const go = within(await screen.findByRole("dialog")).getByRole("button", { name: /^Create/ });
    act(() => {
      go.click();
      go.click();
    });
    await waitFor(() => expect(server.docs).toHaveLength(1));
    expect(calls).toHaveLength(1);
    expect(calls[0]!.map((f) => [f.key, f.workflow_id])).toEqual([
      ["F2", "wf-st-a"],
      ["F1", "wf-st-b"],
      ["F4", "wf-st-c"],
    ]);
    expect(await findings.findAllByRole("link", { name: /^ABC-/ })).toHaveLength(3);
  });

  it("is decided in the header alone, where the header decides", async () => {
    const { server, section } = mount(DOSSIER_AUDIT, { more: start, header: true });
    const findings = within(await card("Findings"));
    expect(findings.queryByRole("button", { name: /^Create/ })).toBeNull();
    fireEvent.click(findings.getByRole("checkbox", { name: "Keep: Two buttons have the same name" }));
    await waitFor(() => expect(parseFindings(section("findings")).find((f) => f.id === "F3")!.kept).toBe(false));
    const create = () => screen.queryByRole("button", { name: /^Create/ }) as HTMLButtonElement | null;
    await waitFor(() => expect(create()?.disabled).toBe(false));
    // One decision in the header: the others wait in the chat.
    const header = within(screen.getByRole("banner", { name: "Header" }));
    expect(header.getAllByRole("button")).toEqual([create()]);
    fireEvent.click(create()!);
    fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /^Create/ }));
    await waitFor(() => expect(server.docs).toHaveLength(1));
    await waitFor(() => expect(create()).toBeNull());
  });

  it("looks at fewer areas when asked, never at none", async () => {
    const { data } = mount(DOSSIER_AUDIT, { more: { metadata: { dossier_start: "look-over", dossier_areas: "speed" } } });
    const only = await screen.findByRole("checkbox", { name: /Speed/ });
    expect(only.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(only);
    fireEvent.click(screen.getByRole("checkbox", { name: /Safety/ }));
    await waitFor(() => expect((data.issue.metadata as Record<string, string>).dossier_areas).toBe("safety,speed"));
  });
});

describe("changing the start along the way", () => {
  it("adds the parts of the other one, and removes nothing", async () => {
    const { section } = mount(DOSSIER_EMPTY, { more: { metadata: { dossier_start: "request" } } });
    const badge = await screen.findByRole("button", { name: "Change the starting point: A request" });
    fireEvent.click(badge);
    fireEvent.click(await screen.findByRole("menuitemradio", { name: /A fault/ }));
    expect(await card("How it happens")).toBeTruthy();
    expect(section("criteria")).toBe("");
  });
});

describe("what is contested", () => {
  const more = { metadata: { dossier_start: "request" } };

  it("shows open objections, folds settled ones, and makes the section to settle", async () => {
    mount(DOSSIER_CONTESTED, { more });
    const pitch = await card("Pitch");
    expect(pitch.textContent).toContain("To settle");
    expect(within(pitch).getByText("Contested by Ada: copying the same order again helps nobody")).toBeTruthy();
    expect(pitch.textContent).not.toMatch(/two days|Objection 2/);
    const fold = within(pitch).getByRole("button", { name: "1 objection settled" });
    fireEvent.click(fold);
    expect(fold.getAttribute("aria-expanded")).toBe("true");
    expect(within(pitch).getByText("Contested by Ada: two days are not enough")).toBeTruthy();
    expect((await card("Already there")).textContent).toContain("Documentation");
  });

  it("is settled and raised in place, and keeps the words", async () => {
    const { section } = mount(DOSSIER_CONTESTED, { more });
    fireEvent.click(within(await card("Pitch")).getByRole("button", { name: /^Settle the objection of Ada/ }));
    await waitFor(() => expect(section("pitch")).toContain("> Objection 2 (settled) **Ada**"));
    expect(section("pitch")).toContain("already filled in.");
    const appetite = await card("Appetite");
    fireEvent.click(within(appetite).getByRole("button", { name: "Object to Appetite" }));
    const box = within(appetite).getByRole("textbox", { name: "Object to Appetite" });
    fireEvent.change(box, { target: { value: "two is not enough" } });
    fireEvent.keyDown(box, { key: "Enter" });
    expect(await within(appetite).findByText(/Contested by .*: two is not enough/)).toBeTruthy();
  });

  it("stops nobody, and is named before the task leaves", async () => {
    const { server } = mount(DOSSIER_CONTESTED, { more });
    const leaves = (await screen.findByText("Still contested")).closest("dl")!;
    expect(leaves.textContent).toContain("Pitch, Ada: copying the same order again helps nobody");
    expect(leaves.textContent!.startsWith("Still contested")).toBe(true);
    expect(leaves.textContent).not.toContain("two days are not enough");
    const go = await screen.findByRole("button", { name: /^Pass on to / });
    await waitFor(() => expect((go as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(go);
    await waitFor(() => expect(server.links).toHaveLength(1));
  });

  it("only shows to a reader, and a failure keeps what was typed", async () => {
    mount(DOSSIER_CONTESTED, { more: { ...more, role: "guest" } });
    expect(within(await card("Pitch")).queryByRole("button", { name: /Settle|Object to/ })).toBeNull();
    cleanup();
    mount(DOSSIER_CONTESTED, { more, overrides: { objectToDossierSection: () => { throw new Error("no"); } } });
    const pitch = await card("Pitch");
    fireEvent.click(within(pitch).getByRole("button", { name: "Object to Pitch" }));
    const box = within(pitch).getByRole("textbox", { name: "Object to Pitch" }) as HTMLInputElement;
    fireEvent.change(box, { target: { value: "kept" } });
    fireEvent.keyDown(box, { key: "Enter" });
    await waitFor(() => expect(failed).toHaveBeenCalled());
    expect(box.value).toBe("kept");
  });
});
