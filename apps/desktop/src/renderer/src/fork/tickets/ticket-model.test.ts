import { describe, expect, it } from "vitest";
import { branchTicket, citedTickets, namesLinear, parseTicket, storedTickets, ticketAt, ticketKey } from "./ticket-model";

const LINEAR = "https://linear.app/acme/issue/ABC-12/a-red-test";
const GITHUB = "https://github.com/acme/site/issues/96";
const teams = new Set(["ABC"]);

describe("ticket links", () => {
  it("reads the address of each tracker, and nothing else", () => {
    expect(ticketAt(LINEAR)).toMatchObject({ provider: "linear", id: "ABC-12" });
    expect(ticketAt(GITHUB)).toMatchObject({ provider: "github", id: "acme/site#96" });
    expect(ticketAt("https://acme.atlassian.net/browse/SHOP-4")).toMatchObject({ provider: "jira", id: "SHOP-4" });
    expect(ticketAt("https://github.com/acme/site/pull/96")).toBeNull();
    expect(ticketAt("https://linear.app/acme/project/abc-12")).toBeNull();
    expect(ticketAt("https://example.com/?next=https://github.com/acme/site/issues/96")).toBeNull();
  });

  it("takes what people type", () => {
    expect(parseTicket(" abc-12 ")).toEqual({ provider: "linear", id: "ABC-12" });
    expect(parseTicket("acme/site#96")).toEqual({ provider: "github", id: "acme/site#96" });
    expect(parseTicket("github.com/acme/site/issues/96")).toMatchObject({ url: GITHUB });
    expect(parseTicket("a red test")).toBeNull();
  });

  it("fits the keys the server accepts", () => {
    expect(ticketKey({ provider: "linear", id: "ABC-12" })).toBe("linear.ABC-12");
    const long = ticketKey({ provider: "github", id: `${"a".repeat(60)}/${"b".repeat(60)}#96` });
    expect(long).toMatch(/^[a-zA-Z_][a-zA-Z0-9_.-]{0,63}$/);
    expect(long.endsWith(".96")).toBe(true);
  });

  it("keeps links and removals apart from what else is on the issue", () => {
    const { linked, removed } = storedTickets({
      "linear.ABC-12": LINEAR,
      "github.acme.site.96": GITHUB,
      "linear.ABC-13": false,
      "linear.ABC-14": "https://example.com",
      pr_number: 4,
    });
    expect(linked.map(({ id }) => id)).toEqual(["ABC-12", "acme/site#96"]);
    expect([...removed]).toEqual(["linear.ABC-13"]);
  });
});

describe("tickets of an issue", () => {
  it("finds those a text names, once each", () => {
    const text = `ABC-12 (${LINEAR}), ABC-13. UTF-8 and FOO-1 are not ours, nor is x/ABC-14 or ABC-15-old.`;
    expect(citedTickets(text, teams).map(({ id }) => id)).toEqual(["ABC-12", "ABC-13"]);
  });

  it("finds the one a branch is about", () => {
    expect(branchTicket("feat/abc-12-red-test", teams)).toEqual({ provider: "linear", id: "ABC-12" });
    expect(branchTicket("abc-12", teams)?.id).toBe("ABC-12");
    expect(branchTicket("feat/other-12-abc", teams)).toBeNull();
    expect(branchTicket("feat/xabc-12", teams)).toBeNull();
    expect(branchTicket(null, teams)).toBeNull();
  });

  it("knows when Linear is missing", () => {
    expect(namesLinear("See ABC-12", [{ branch: "feat/abc-12-x" }], "MUL")).toBe(true);
    expect(namesLinear("See ABC-12 in Linear", [], "MUL")).toBe(true);
    expect(namesLinear("MUL-4 comes from Linear", [], "MUL")).toBe(false);
    expect(namesLinear("UTF-8 everywhere", [{ branch: "feat/names" }], "MUL")).toBe(false);
  });
});
