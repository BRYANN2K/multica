// @vitest-environment node
import { describe, expect, it } from "vitest";
import { plainExcerpt } from "./excerpt";

describe("plainExcerpt", () => {
  it.each([
    ["a heading's key", "...teria {#criteria .criteria}\n\n- AC-1: It stays.\n- AC-2: With a finger...", "...teria AC-1: It stays. AC-2: With a finger..."],
    ["a key cut at the start", "...ria .criteria}\n\nIt stays", "... It stays"],
    ["a key cut at the end", "## Criteria {#crit...", "Criteria..."],
    ["headings, quotes and boxes", "## One\n> Two\n- [ ] Three\n- [x] Four", "One Two Three Four"],
    ["a heading right after the cut", "...## One", "... One"],
    ["bold and code", "**Bold** and `code` and ~~gone~~ and _soft_", "Bold and code and gone and soft"],
    ["links, whole and cut", "See [the guide](https://example.com/a) and [more](https://exam...", "See the guide and more"],
    ["a mention", "[@Ada](mention://agent/a1) said", "@Ada said"],
    ["a code block", "Run\n```sh\nmake up\n```\nthen", "Run make up then"],
    ["a table", "| a | b |\n|---|---|\n| c | d |", "| a | b | | c | d |"],
  ])("drops %s", (_, raw, plain) => expect(plainExcerpt(raw)).toBe(plain));

  it("leaves what is no mark", () => {
    for (const text of ["snake_case stays", "issue #12 - 3 * 4 > 2".replace(" * ", " x "), "{ a: 1 }", "C# and F#", "a < b"]) expect(plainExcerpt(text)).toBe(text);
  });
});
