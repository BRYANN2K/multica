import { expect, it } from "vitest";
import { branchNames, pullOf, reposIn, waitingBetween } from "./branches";

const commit = (subject: string, body = "") => ({ subject, body });

it("finds the pull request of a commit, merged or squashed", () => {
  expect(pullOf("feat: a cart (#12)")).toEqual({ number: 12, title: "feat: a cart" });
  expect(pullOf("Merge pull request #13 from acme/cart", "\nKeep the cart\n\nMore")).toEqual({ number: 13, title: "Keep the cart" });
  expect(pullOf("fix #14 for good")).toBeNull();
});

it("counts the others apart, and leaves out what already went under one commit", () => {
  const missing = [commit("feat: a (#1)"), commit("feat: b (#2)"), commit("wip"), commit("feat: c (#3)")];
  expect(waitingBetween(missing, [commit("release (#9)", "* feat: a (#1)\n* feat: b (#2)")])).toEqual({ pulls: [{ number: 3, title: "feat: c" }], others: 1 });
});

it("reads names and repositories once each", () => {
  expect(branchNames(" dev, staging ,,dev, main")).toEqual(["dev", "staging", "main"]);
  const repo = (url: string) => ({ resource_type: "github_repo", resource_ref: { url } }) as never;
  expect(reposIn([repo("https://github.com/acme/shop.git"), repo("git@github.com:Acme/shop"), repo("https://example.com/x/y")])).toEqual(["Acme/shop"]);
});
