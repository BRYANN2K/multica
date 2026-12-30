// @vitest-environment node
import { EventEmitter } from "node:events";
import type { BrowserWindow, WebContents } from "electron";
import { expect, it, vi } from "vitest";
import { browserKey, listenInPage, typeAsAgent } from "./page-shortcuts";

const press = (key: string, held: object = {}) => ({
  type: "keyDown",
  key,
  meta: true,
  control: false,
  alt: false,
  shift: false,
  isAutoRepeat: false,
  ...held,
}) as never;

it("knows the keys of a browser, on each system", () => {
  expect(browserKey(press("l"), "darwin")).toBe("address");
  expect(browserKey(press("f"), "darwin")).toBe("find");
  expect(browserKey(press("r"), "darwin")).toBe("reload");
  expect(browserKey(press("R", { shift: true }), "darwin")).toBe("reload-fresh");
  expect(browserKey(press("r", { meta: false, control: true }), "linux")).toBe("reload");
  expect(browserKey(press("r", { meta: false, control: true }), "darwin")).toBeNull();
  expect(browserKey(press("l", { alt: true }), "darwin")).toBeNull();
  expect(browserKey(press("l", { type: "keyUp" }), "darwin")).toBeNull();
});

function page() {
  const guest = new EventEmitter() as unknown as WebContents & EventEmitter;
  const contents = { focus: vi.fn(), send: vi.fn() };
  const app = vi.fn();
  listenInPage({ webContents: contents } as unknown as BrowserWindow, guest, app);
  const type = (key: string) => {
    const event = { preventDefault: vi.fn() };
    // The keys of the system the tests run on.
    guest.emit("before-input-event", event, press(key, process.platform === "darwin" ? {} : { meta: false, control: true }));
    return event;
  };
  return { type, contents, app, guest };
}

it("takes its keys from the page, and leaves the app its own", () => {
  const { type, contents, app } = page();
  expect(type("l").preventDefault).toHaveBeenCalled();
  expect(contents.focus).toHaveBeenCalled();
  expect(contents.send).toHaveBeenCalledWith("fork-browser:key", { key: "address" });
  type("2");
  expect(app).toHaveBeenCalledTimes(1);
  type("=");
  expect(app).toHaveBeenCalledTimes(1);
});

it("keeps the keys of an agent in the page", () => {
  const { type, contents, app, guest } = page();
  typeAsAgent(guest, () => {
    expect(type("r").preventDefault).not.toHaveBeenCalled();
    type("w");
  });
  expect(contents.send).not.toHaveBeenCalled();
  expect(app).not.toHaveBeenCalled();
  type("w");
  expect(app).toHaveBeenCalledTimes(1);
});
