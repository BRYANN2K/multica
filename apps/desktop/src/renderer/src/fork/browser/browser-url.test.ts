// @vitest-environment node
import { describe, expect, it } from "vitest";
import { parseAddress, shortAddress } from "./browser-url";

describe("parseAddress", () => {
  it.each([
    ["localhost:5173", "http://localhost:5173/"],
    ["5173", "http://localhost:5173/"],
    [":3000/login?next=/a", "http://localhost:3000/login?next=/a"],
    ["127.0.0.1:8080/x", "http://127.0.0.1:8080/x"],
    ["0.0.0.0:4000", "http://localhost:4000/"],
    ["app.localhost:3000", "http://app.localhost:3000/"],
    ["[::1]:3000", "http://[::1]:3000/"],
    ["192.168.1.20", "http://192.168.1.20/"],
    ["example.com", "https://example.com/"],
    ["example.com:8443/a", "https://example.com:8443/a"],
    ["http://example.com", "http://example.com/"],
  ])("opens %s", (typed, url) => {
    expect(parseAddress(typed)).toBe(url);
  });

  it.each(["", "hello", "two words", "javascript:alert(1)", "file:///etc/hosts", "data:text/html,x", "http://"])(
    "refuses %j",
    (typed) => {
      expect(parseAddress(typed)).toBeNull();
    },
  );

  it("shortens for display", () => {
    expect(shortAddress("http://localhost:5173/")).toBe("localhost:5173");
  });
});
