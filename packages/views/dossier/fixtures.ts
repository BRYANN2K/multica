/**
 * Synthetic dossiers and a small server for them, used by the tests and the
 * capture harness. Not part of the app.
 */

import { ApiError } from "@multica/core/api";
import { composeDossier, parseDossier, splitObjections } from "@multica/core/dossier";
import type { FindingInput, PassIssueInput, StartingPoint } from "@multica/core/types";
import type { Fixture, FixtureOptions } from "../window/task-view/fixtures";

export const POINTS: StartingPoint[] = [
  {
    key: "request",
    name: "A request",
    help: "A need, a wish, a message received.",
    example: "a follow-up from a confirmed order",
    icon: "lightbulb",
    color: "#a855f7",
    fields: [{ key: "appetite", label: "How much is it worth?", help: "The size we accept, not an estimate." }],
    sections: [
      { key: "pitch", title: "Pitch", help: "The problem, for whom, and what changes." },
      { key: "sources", title: "Already there", kind: "sources", help: "What exists, in the code and elsewhere." },
      { key: "code", title: "Code read", kind: "code", help: "Each file, and whether it has to change." },
      { key: "flow", title: "How it goes", kind: "diagram", help: "Who does what, in order." },
      { key: "options", title: "Ways to compare", kind: "options", help: "At least two, side by side." },
      { key: "criteria", title: "Criteria", kind: "criteria", help: "What will say that it is good." },
      { key: "appetite", title: "Appetite", help: "The size we accept." },
      { key: "out", title: "What is out", kind: "list", help: "What we will not do." },
      { key: "unchecked", title: "Not checked", kind: "unchecked", help: "What nobody looked at." },
    ],
  },
  {
    key: "fault",
    name: "A fault",
    help: "Something does not work.",
    example: "the picture goes away on the phone",
    icon: "bug",
    color: "#ef4444",
    lane_key: "short",
    fields: [{ key: "repro", label: "How does it happen?", long: true, required: true }],
    sections: [
      { key: "repro", title: "How it happens" },
      { key: "cause", title: "Cause" },
    ],
  },
  {
    key: "choice",
    name: "A choice of design",
    help: "Settle how a part is built.",
    example: "should a request become a queue?",
    icon: "compass",
    color: "#3b82f6",
    sections: [{ key: "options", title: "Options", kind: "options" }],
  },
  {
    key: "look-over",
    name: "Look it all over",
    help: "Look at a whole area and sort what comes out.",
    example: "the whole app before the season",
    icon: "scan-line",
    color: "#22c55e",
    fields: [],
    sections: [
      { key: "findings", title: "Findings", kind: "findings", help: "What comes out, sorted." },
      { key: "holds", title: "What holds", kind: "list", help: "What was looked at and is good." },
      { key: "unseen", title: "Not looked at", kind: "unchecked", help: "What was left out." },
    ],
    audit: {
      areas: [
        { key: "safety", name: "Safety", help: "Data, rights, secrets, dependencies.", icon: "shield", color: "#ef4444" },
        { key: "speed", name: "Speed", help: "Pages, queries, weight.", icon: "gauge", color: "#f59e0b" },
        { key: "code", name: "Code and debt", help: "Duplicates, tests that are missing.", icon: "code", color: "#3b82f6" },
        { key: "use", name: "Ease of use", help: "Screens, words, keyboard.", icon: "eye", color: "#22c55e" },
      ],
    },
  },
];

/** Starting points of any number, with other names and in another language. */
export const manyPoints = (count: number, name = (i: number) => `起点 ${i + 1}`): StartingPoint[] =>
  Array.from({ length: count }, (_, i) => ({
    key: `p${i + 1}`,
    name: name(i),
    sections: [{ key: "texte", title: "Le texte" }],
  }));

const REQUEST = `When a visit ends with work left to do, we type everything again. We want the next one to start from the order that was just confirmed.

- https://example.com/shop/ABC-212`;

const BODIES: Record<string, string> = {
  pitch:
    "A technician who finishes an order often has a **second visit** to plan. Today they copy the customer, the place and the device by hand, and one time in five something is wrong.\n\nThe confirmed order offers to create the next request, already filled in.",
  sources:
    "- [Create an order from a request](https://example.com/shop/blob/dev/core/order.go): the same fields are copied there\n- [ABC-212 Plan a second visit](https://example.com/shop/ABC-212): asked by three people\n- [How others chain visits](https://example.org/articles/chained-visits)",
  code:
    "- `core/order.go` (exists) Confirms an order and keeps what was left\n- `core/request.go` (exists) Creates a request\n- `core/visit.go` (exists) Plans a visit, one at a time\n- `ui/Banner.tsx` (change) Shows the button once confirmed",
  flow:
    "1. **Order confirmed** never changed after\n2. **Work remains** said by the technician\n3. **Banner** shown once\n4. **Button** ui/Banner.tsx\n5. **Create the next one** (create) the missing link\n6. **Request filled in** core/request.go\n7. **Visit planned** core/visit.go\n8. **You confirm** one click",
  options:
    "### A button on the banner\n\nShown once the order is confirmed. One click, then the filled request.\n\n- Two screens to change\n- Nothing new to learn\n\n### A question when confirming\n\nThe confirmation asks whether work remains.\n\n- One screen more for everybody\n- Nobody forgets",
  criteria:
    "| AC | Criterion |\n| --- | --- |\n| AC-1 | A confirmed order offers to create the follow-up. |\n| AC-2 | The follow-up keeps the customer, the place and the device. |\n| AC-3 | An order not yet confirmed offers nothing. |",
  appetite: "Two days, no more. Past that, the button alone.",
  out: "- Several follow-ups at once\n- Any change to the planning",
};

const chosen = BODIES.options!.replace("### A button on the banner", "### A button on the banner {.chosen}\n\n> It fits in the appetite, and the banner is already read.");

const dossier = (bodies: Record<string, string>, point = POINTS[0]!, preamble = REQUEST) =>
  composeDossier(preamble, (point.sections ?? []).map((s) => ({ ...s, body: bodies[s.key] })));

/** Begun: half of it is still empty or to settle. */
export const DOSSIER_BEGUN = dossier(BODIES);
/** Somebody objects, and its sources say what they are. */
export const DOSSIER_CONTESTED = dossier(
  {
    ...BODIES,
    pitch: "> Objection 1 (settled) **Ada**: two days are not enough\n\n> Objection 2 (open) **Ada**: copying the same order again helps nobody\n\nThe confirmed order offers to create the next request, already filled in.",
    sources: BODIES.sources!.replace("order.go):", "order.go) (code):").replace("ABC-212):", "ABC-212) (issue):").replace("chained-visits)", "chained-visits) (doc) how it is usually done"),
  },
  POINTS[0],
  "",
);
/** Ready to leave. */
export const DOSSIER_READY = dossier({ ...BODIES, options: chosen, unchecked: "- The same move from a phone without network" });
export const DOSSIER_EMPTY = dossier({}, POINTS[0], "The next visit should start from the order.");

const FINDINGS = [
  ["F1", "medium", "The list of orders reads each customer one by one", "core/orders.go:118", "212 queries for 100 rows", "Compose"],
  ["F2", "high", "A former member still opens a shared link", "core/links.go:40", "Tried with a removed account", "Explore"],
  ["F3", "low", "Two buttons have the same name", "ui/OrderActions.tsx:22", "Read aloud twice the same", ""],
  ["F4", "medium", "Nothing tests a refused payment", "core/pay_test.go", "0 test of 14 covers it", "Assemble"],
];
export const DOSSIER_AUDIT = dossier(
  {
    findings: [
      "| # | Severity | Finding | Source | Evidence | Studio | Keep |",
      "| --- | --- | --- | --- | --- | --- | --- |",
      ...FINDINGS.map((row) => `| ${row.join(" | ")} | yes |`),
    ].join("\n"),
    holds: "- Passwords are never written in the logs\n- Every page opens in under a second on a phone\n- Copies are restored each week",
    unseen: "- The payment provider's own pages",
  },
  POINTS[3],
  "Look at the whole shop before the season.",
);

/** A diagram of `count` boxes with long names, and links that are no single path. */
export const branchingDiagram = (count: number) =>
  composeDossier("A wide one.", [
    {
      key: "flow",
      title: "Every road",
      kind: "diagram",
      body: Array.from({ length: count }, (_, i) => {
        const to = i % 7 === 3 ? ` -> ${[i + 2, i + 5].filter((n) => n <= count).map((n) => `Step ${n}`).join("; ")}` : i % 11 === 10 ? " -> Step 1" : "";
        return `- **Step ${i + 1}**${i % 5 === 4 ? " (create)" : ""} ${i % 3 ? "Zahlungsabwicklungsprüfung and what follows from it" : "short"}${to}`;
      }).join("\n"),
    },
  ]);

/** A dossier of `count` sections with long words in each. */
export const longDossier = (count: number, words = 400) =>
  composeDossier("A long one.", Array.from({ length: count }, (_, i) => ({ key: `s${i}`, title: `Part ${i}`, body: `${"word ".repeat(words)}\n\n\`\`\`\n## Not a section {#nope}\n\`\`\`` })));

/** A version is the text itself here: equal texts, equal versions. */
const versionOf = (body: string) => `v:${body.length}:${body}`;

/** The writer of the sections that were written, as the server reads it from its history. */
const AGENT = { updated_by_type: "agent", updated_by_id: "agent-1" };

/**
 * The server side of a dossier over the fixture's task: one section at a time,
 * refused when it moved. `now` is when its sections were written.
 */
export function dossierServer(data: Fixture, now = new Date(Date.now() - 2 * 60_000).toISOString()) {
  const issue = data.issue as Fixture["issue"] & { description_revision?: number };
  issue.description_revision ??= 1;
  const writers = new Map<string, { updated_by_type: string; updated_by_id: string; updated_at: string }>();
  const created: Record<string, unknown>[] = [];
  const links: Record<string, unknown>[] = [];
  const docs: Record<string, unknown>[] = [];
  const workflowOf = () => data.workflows.find((w) => w.id === data.project.workflow_id) as unknown as { starting_points?: StartingPoint[] };
  const read = () =>
    parseDossier(issue.description).sections.map(({ body, ...s }) => ({
      ...s,
      content: body,
      version: versionOf(body),
      ...(body ? (writers.get(s.key) ?? { ...AGENT, updated_at: now }) : {}),
    }));
  const write = (key: string, body: string, by = { type: "member", id: "me" }) => {
    const { preamble, sections } = parseDossier(issue.description);
    issue.description = composeDossier(preamble, sections.map((s) => (s.key === key ? { ...s, body } : s)));
    issue.description_revision! += 1;
    writers.set(key, { updated_by_type: by.type, updated_by_id: by.id, updated_at: new Date().toISOString() });
  };
  const handOn = (kind: string, workflowId: string, title: string) => {
    const old = links.find((l) => l.kind === kind && l.title === title && (l.to_studio as { workflow_id: string }).workflow_id === workflowId);
    if (old) return { created: false, link: old };
    const n = 90 + links.length;
    const studio = data.studios.find((s) => `wf-${s.key}` === workflowId);
    const link = {
      id: `link-${n}`,
      kind,
      title,
      source: null,
      target: { id: `linked-${n}`, identifier: `ABC-${n}`, title, status: "collect", project_id: data.project.id, workflow_id: workflowId },
      from_studio: null,
      to_studio: { workflow_id: workflowId, step_key: studio?.key ?? null, name: studio?.name ?? null, workflow_name: null },
      created_at: now,
    };
    links.push(link);
    return { created: true, link };
  };
  return {
    created,
    links,
    docs,
    /** Somebody else writes, as an agent does while a person types. */
    write,
    read,
    calls: {
      getIssueDossier: () => ({
        supported: true,
        revision: issue.description_revision,
        start_key: (issue.metadata as Record<string, string>).dossier_start ?? null,
        areas: ((issue.metadata as Record<string, string>).dossier_areas ?? "").split(",").filter(Boolean),
        preamble: parseDossier(issue.description).preamble,
        sections: read().map(({ content, ...s }) => ({ updated_at: null, updated_by_type: null, updated_by_id: null, ...s, body: content })),
      }),
      getDossierVersions: (_id: string, key: string) => {
        const body = read().find((s) => s.key === key)?.content ?? "";
        return [
          { revision: 3, content: body, updated_at: now, ...AGENT },
          { revision: 2, content: body.split("\n\n")[0] ?? "", updated_at: new Date(Date.parse(now) - 3_600_000).toISOString(), updated_by_type: "member", updated_by_id: "me" },
          { revision: 1, content: "", updated_at: new Date(Date.parse(now) - 7_200_000).toISOString(), ...AGENT },
        ];
      },
      writeDossierSection: (_id: string, key: string, input: { content: string; base_version: string }) => {
        const section = read().find((s) => s.key === key)!;
        if (section.version !== input.base_version) {
          throw new ApiError("section changed", 409, "Conflict", { code: "section_changed", content: section.content, version: section.version });
        }
        write(key, input.content);
        const { content, ...saved } = read().find((s) => s.key === key)!;
        return { updated_at: null, updated_by_type: null, updated_by_id: null, ...saved, body: content };
      },
      objectToDossierSection: (_id: string, key: string, input: { text: string } | { settle: number }) => {
        const was = read().find((s) => s.key === key)!.content;
        const { objections, rest } = splitObjections(was);
        const next = "settle" in input
          ? objections.map((o) => (o.number === input.settle ? { ...o, settled: true } : o))
          : [...objections, { number: objections.length + 1, settled: false, by: "Ada", text: input.text }];
        write(key, [...next.map((o) => `> Objection ${o.number} (${o.settled ? "settled" : "open"}) **${o.by}**: ${o.text}`), rest].filter(Boolean).join("\n\n"));
        const { content, ...saved } = read().find((s) => s.key === key)!;
        return { updated_at: null, updated_by_type: null, updated_by_id: null, ...saved, body: content };
      },
      setDossierStart: (_id: string, input: { key: string; areas?: string[] }) => {
        const point = workflowOf().starting_points?.find((p) => p.key === input.key);
        const { preamble, sections } = parseDossier(issue.description);
        const missing = (point?.sections ?? []).filter((s) => !sections.some((old) => old.key === s.key));
        issue.description = composeDossier(preamble, [...sections, ...missing]);
        issue.description_revision! += 1;
        issue.metadata = { dossier_start: input.key, ...(input.areas ? { dossier_areas: input.areas.join(",") } : {}) } as never;
      },
      createIssue: (input: Record<string, unknown>) => {
        const same = created.find((c) => c.request_key === input.request_key);
        if (!same) created.push(input);
        return { ...data.issue, id: `new-${input.request_key as string}`, identifier: "ABC-90" };
      },
      getIssueHandoffs: () => ({ supported: true, issue_id: data.issue.id, came_from: [], came_out: links, path: [] }),
      passIssue: (_id: string, input: PassIssueInput) => handOn("passed", input.workflow_id, input.title ?? data.issue.title),
      createIssueFindings: (_id: string, { findings }: { findings: FindingInput[] }) => findings.map((f) => ({ key: f.key, ...handOn("finding", f.workflow_id, f.title) })),
      createDoc: (input: Record<string, unknown>) => {
        docs.push(input);
        return { id: `doc-${docs.length}`, ...input };
      },
      setIssueMetadata: (_id: string, key: string, value: string) => {
        issue.metadata = { ...issue.metadata, [key]: value } as never;
        return { metadata: issue.metadata };
      },
    } as Record<string, (...args: never[]) => unknown>,
  };
}

/** A studio whose first step shows the dossier, as its workflow would be set. */
export const dossierOptions = (description: string, more: Partial<FixtureOptions> = {}): FixtureOptions => ({
  title: "Create the next request from a confirmed order",
  description,
  steps: [
    { key: "talk", name: "Talk", icon: "feather", view: "dossier" },
    { key: "settle", name: "Settle", icon: "list-checks" },
  ],
  status: "talk",
  running: false,
  pull: null,
  startingPoints: POINTS,
  ...more,
});
