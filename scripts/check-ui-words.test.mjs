import assert from "node:assert/strict";
import test from "node:test";

import { wordViolations } from "./check-ui-words.mjs";

const keys = (locale, namespace, strings) => wordViolations(locale, namespace, strings).map((found) => found.key);

test("refuses a card or a ticket where a task is meant", () => {
  assert.deepEqual(keys("en", "chat", { a: "Open the card", b: { c: "2 tickets" } }), ["chat.a", "chat.b.c"]);
  assert.deepEqual(keys("fr", "plan", { a: "La carte attend" }), ["plan.a"]);
  assert.deepEqual(keys("ko", "plan", { a: "카드를 넘겼습니다" }), ["plan.a"]);
});

test("reads neither placeholders nor markup, and leaves the listed keys", () => {
  assert.deepEqual(keys("en", "chat", { a: "{{card}}: run failed", b: "<card>Task</card>", c: "Discard the change" }), []);
  assert.deepEqual(keys("en", "billing", { a: "No card needed" }), []);
  assert.deepEqual(keys("en", "workbench", { a: "Link a ticket" }), []);
});
