import { describe, expect, it } from "vitest";
import { DEFAULT_RUN_VIEW_SETTINGS } from "@multica/core/chat/run-view-store";
import { isWaitCommand } from "./run-waits";

const waits = (command: string, rules = {}) => isWaitCommand(command, { ...DEFAULT_RUN_VIEW_SETTINGS, ...rules });

describe("isWaitCommand", () => {
  it.each([
    "sleep 45",
    "sleep 2m",
    "sleep 45; cat out.log; uptime",
    "sleep 20; sleep 20 && tail -5 out.log",
    "until grep -qE 'DONE|FAILED' out.log; do sleep 10; done; head -c 5000 out.log",
    "while true; do s=$(gh run view 12 --json status -q .status); [ \"$s\" = completed ] && break; sleep 15; done",
    "for i in $(seq 1 60); do gh pr checks 12 | grep -q pending || break; sleep 5; done",
    'O=$(ls out/*.log | head -1); e=$((SECONDS+585)); until grep -q "== run 2" $O || [ $SECONDS -gt $e ]; do sleep 15; done; grep -E "== |FAIL" $O',
    'until [ "$("$MULTICA_GH_PATH" run view 1 --json status -q .status)" = completed ]; do sleep 30; done',
    "git diff origin/main HEAD -- src | head; sleep 60; git -C ../app log -1",
    "gh run watch 123 --exit-status",
    "gh pr checks 12 --repo acme/app --watch",
    "/bin/zsh -lc 'sleep 60'",
  ])("waits: %s", (command) => expect(waits(command)).toBe(true));

  it.each([
    "sleep 5; cat out.log",
    "sleep 60; pnpm test",
    "until curl -s localhost:3000; do sleep 1; done; pnpm e2e",
    "for w in 390 800; do browser viewport $w; sleep 1; done",
    "for i in 1 2 3; do sleep 1; echo $i; done",
    "gh pr checks 12",
    "sleep 60; git push",
    "sleep 90 && gh pr merge 12",
    "sleep 90; R=$(gh workflow run ci.yml); echo $R",
    "sleep 40; sed -i '' s/a/b/ file",
    "echo 'sleep 60'",
    "cat > wait.sh <<'E'\nsleep 60\nE",
    "pnpm build",
    "",
  ])("works: %s", (command) => expect(waits(command)).toBe(false));

  it("follows the settings", () => {
    expect(waits("sleep 45", { waitSeconds: 60 })).toBe(false);
    expect(waits("glab ci status --live")).toBe(false);
    expect(waits("glab ci status --live", { waitCommands: ["glab ci status --live"] })).toBe(true);
    expect(waits("gh run watch 1", { waitCommands: [] })).toBe(false);
  });
});
