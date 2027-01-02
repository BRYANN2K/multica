# What this fork changes

A fork of [multica-ai/multica](https://github.com/multica-ai/multica). Most of its work lives in files of its own
(`apps/desktop/src/*/fork`, and every file the original does not have). This page names the
files it **shares** with the original, because those are the ones a merge can break.

- After a merge, go through the features below in the packaged app.
- When a change touches one more shared file, add it here with its feature.
- `node scripts/fork-status.mjs` counts the commits behind and the files that would conflict, and names the shared
  files missing from this page. It changes nothing.

## Merging the original

1. `git fetch upstream`, then `node scripts/fork-status.mjs`.
2. Merge `upstream/main` on a branch of its own. Never rebase: the fork is published.
3. Take `pnpm-lock.yaml` from the original, then install with the version in `packageManager`.
4. Give the migrations of `run_file_changes` the next free numbers (`node scripts/check-migration-numbers.mjs --base upstream/main`).
   They can run twice without effect.
5. In French, an issue of Multica is a "tâche". The locale tests refuse the word "ticket".

## Features

| Id | Feature | Why it touches shared files |
| --- | --- | --- |
| `diffs-pr` | Pull request diffs on an issue | The files of a linked pull request are read from GitHub by the server and shown beside the issue. |
| `annotate` | Notes on a page | Elements of a page open in the built-in browser are annotated and handed to an agent. |
| `calls` | Skill and MCP calls | A call names its skill or its server, keeps its raw name in the tooltip, and never shows hidden details. |
| `gc` | Checkouts of squash merges | The daemon reclaims the checkout of a branch merged as one commit. |
| `envs` | Environment links for agents | A declared environment answers with a link an agent can open. |
| `history` | Workflow history of an issue | The steps an issue went through, who held it and for how long. |
| `runfiles` | Files changed by a run | The daemon records what a run changed; the server keeps it; the transcript shows it and takes notes on lines. |
| `builds` | Builds of the fork | Its own server image and Mac app. |
| `workbench` | Workbench of the desktop app | Browser, files, diffs and terminals beside the work, for the member and for agents. |
| `stalled` | No step stalls silently | A workflow step whose run ended without moving the issue gets one follow-up, then tells a member. |
| `external` | Issues of Linear, GitHub and Jira | Linked to a task, opened as a page, and turned into tasks. |
| `fallback` | Backup models | A run moves to the next model of the agent when one cannot finish it. |
| `chat` | Chat page | One block per bot, a quiet reading column, the effort slider, cards read as conversations, previews in tabs. |
| `first` | First message of a chat | An empty chat opens on a place drawn in points, with the light of the agent it is for: its shape comes from the letters of the name, its size and color from the effort (`views/chat/components/first-message`, `views/common/soul-orb.tsx`). In a discussion the same light shows what the agent is doing (`views/chat/components/soul`). The place and the lights are two settings. In the full window, two chips come before the agent's starters: how many decisions wait for the person, which leads to Pilot, and the last discussion (`first-message/first-starters.tsx`). With the full window, the home draws this place behind the whole window: one light, the box glides to its new spot after the dive. |
| `pulls` | Pull requests in a chat | One named in an answer gets a live card; the agent can watch it, run a red check again, and merge the commit a person approved. |
| `model` | Model and effort | The model as a body of light, its effort as a plane dragged through it. In a chat, the providers, their models and the effort unfold inside the message box. |
| `plan` | Plan and Results pages | The Plan takes the place of the Inbox, whose notifications keep a page; the results are counted on the tasks. |
| `train` | Merge train | Approved pull requests merged in order from the Plan. `.multica/train.toml` of a repository says where to, and which files keep both sides. A branch that keeps no merge commit takes squashes, one after the other. |
| `phone` | For you, on a phone | On a narrow screen the Plan is a list of decisions: answer, approve a spec, send back, choose the next train. |
| `branch` | Continue from an answer | A new chat continues from an earlier answer: the daemon forks the provider session at that turn, the first chat keeps its own. |
| `promises` | Kept promises | Held criteria of done tasks, in one document per project. Their commands run again after each merge, in a folder macOS closes on the rest. |
| `reading` | Which pull request first | In "For you", the ones that change the same files are put in order, and each says why. |
| `release` | Where the code is | Off until configured per workspace, project and repository. One line for each branch a release goes through: its last arrival, what it waits for, and a card to promote it. Read only. |
| `decisions` | Decisions in the Plan | An open card with the label of the setting asks for a choice, says what it frees, and closes once answered. |
| `returns` | Rules drawn from returns | The results list what was refused and why. The third return with one cause proposes one line for a skill, which a person accepts, edits, refuses or takes out. |
| `guide` | Review guide | A review opens on what moved, what changes for the user, what the agent chose alone, and the files in the order to read them. |
| `tabs` | Tabs of a project | Open tabs belong to the project on screen. |
| `enter` | Enter sends in the chat | The chat has its own send key, Enter unless changed in the settings. Every other field keeps Send. |
| `look` | Calm look | Depth, softer greys and page titles that stand out, as an option of the Default theme. A ring around the picture of an agent says its state. |
| `ux` | Reading and errors | Headers and composers stay in view, page keys work without a click, a failed load is said, one word for one thing. |
| `window` | Full window | The frame as one window: three top-bar modes (Home, Inbox, Factory), one side list with dynamic per-machine quota dock (`views/window/side-quotas.tsx`), symmetric two-pane tab bars (`fork/window/pane-tab-bar.tsx`) scoped by project with drag-and-drop across panes and one-click merge-all-left, and a dual-slot `BrowserHost` that moves tabs without reloading `<webview>`. It has the night, the desktop or nothing behind it, and one setting goes back to the classic layout. Inbox unifies decisions, PR reviews, failed runs and local changes under one count and inline filters. A second frame, Studio, is a setting (`fork/window/studio-top.tsx`, `views/window/studio`): a top dock with Home, Inbox, Issues and the project's studios, a project menu and an agents menu in place of the side list, one list behind the gear for the space's pages and the settings' sections, and three lists under the home's message box. Plan rings (`views/window/plans.tsx`) show in its top bar what is left of each plan; the plan chip beside them is not mounted yet. In this frame the search opens on what waits for the person, then the commands (`views/search/for-you.tsx`); the agents are cards with the table one link away (`views/agents/components/agent-cards.tsx`); Studios and steps begins with the project's chain, and Appearance with the place (`views/settings/components/simple/studio-steps.tsx`, `studio-look.tsx`). |
| `pickup` | Immediate pickup | A woken task that a claim leaves behind is asked for again within seconds, and both logs say why. |
| `panel` | Right panel views | A person, or the agent working for them, keeps views beside the work. They are stored per person, can be undone, and are written with `multica panel`. |
| `choices` | Choices as buttons | A question with choices ends with a `choices` block; the server keeps them as the quick actions of the answer. |
| `chat` | Chat in the window | Numbered choices, one live line per task named, search, `/watch`, quote or turn a selection into a task, and what changed since the last visit (`views/chat/components/extras`). |
| `runtime-truth` | Models, effort and quota as each CLI says them | Discovery and quota come from the protocol or the CLI, and an unknown quota says why. |
| `settings` | Ten settings sections | The desktop app shows ten sections instead of one page per feature (`views/settings/components/simple`): each composes the pages of before, old addresses and search lead to the block and line, what cannot work is left out, and a machine update asks first. The web keeps the pages as they were. |
| `vibe` | Mistral Vibe runtime | A new provider is listed in every provider registry. |
| `queue` | Review queue | Review opens the pull requests that wait for the person, the one that waited longest first, then those still checked or worked on. Pilot reads more easily and the task page takes the new look. |
| `lights` | Agent lights | Every agent is a light of its own, with an editor in its settings and a compact model selector. The place wears the lights of the agents at work. |
| `place` | Place in points | The window stands in a place made of living points, on the home and behind every mode, drawn off the main thread with GPU scroll offset tracking and smooth calm-field mask cross-fade. The home is a hall seen from inside, its door open on the shrine. A setting turns it off; it stays still when the window is hidden or motion is reduced. |
| `factory` | Factory | The live map of a workflow: watch its tasks move, follow one, edit the steps and draft a new one. In live mode, return and branch wires stay hidden at rest and reveal on step hover or focus, lanes filter steps dynamically, and desktop task chips open in a split pane tab. The server answers lanes, zones, checks, limits, drafts, live counts and verdicts. An optional step carries a condition (`condition`) and a lane a text for people (`note`), both shown, never read by an agent as a rule. |
| `discussion` | The model of a discussion | A model or effort chosen under the message box belongs to that discussion (migration 1109), is copied onto its runs and handed to the daemon at claim; a run can go to a runtime that is not the agent's. Chat opens on the last discussion, a message or the home's words become a task, and generic starters show only in an empty workspace. A project's own discussion opens in Chat by its link, without appearing in the side list., The model of a discussion | A model or effort chosen under the message box belongs to that discussion (migrations 1109 and 1110), and generic starters show only in an empty workspace. |
| `pipeline` | Pipeline of studios | A project can name a workflow whose steps name other workflows (`project.pipeline_workflow_id`, migration 1112). `GET`/`PUT /api/projects/{id}/pipeline` reads the studios with their counts and sets it, a new task can name a studio, and the project's factory page opens any of them. |
| `handoffs` | From one studio to the next, and versions | A task passes to another studio as a new linked task with a versioned contract (`issue_handoff`, migrations 1121 to 1124), a question goes back, findings become tasks, and factory lists carry each task's path. A repository names `release_roads`; a version is a task moved by the merges that reach their branches (`project_version`, `version_arrival`, migrations 1125 to 1128). A project that names no road keeps the one release branch. The palette shows a task passed on once, at its current studio (`/api/issues/passed`, `core/delivery/passed.ts`). |
| `step-words` | The words of a step, and writing as the first step | A step carries up to six quick replies for its agent (`replies`, stored with the other factory fields), shown above the chat box. A starting point can say that writing the task is its whole first step (`first_step_done`): with its questions answered, the task begins on the next one and the history keeps the first. A release road's branch can say what people call arriving there (`name`). Models and efforts are named by one helper (`views/model-setting/names.ts`), and the description says the marks of a dossier's lines in words (`core/dossier/marks.ts`, `views/dossier/mark-words.ts`). |
| `person-steps` | A person's step holds | An agent cannot take a task past a step a person holds, nor off it but back or to cancelled (`issueworkflow/personstep.go`, `handler/person_steps.go`): status changes, batches, passing on, managed runs. Nor can it change the road instead: a new lane without a step still ahead, another project once work has begun, entering a project past one, or an issue it created past one and linked to a pull request. Nor can it loosen the step in a workflow in force (`issueworkflow/loosening.go`, `handler/person_hold.go`): publish, direct edit, handoff, delete, the project's workflow, pipeline or lead, archiving a status of Default; `workflow update --draft` saves the change for a person. A merge made by an agent's run is recorded and leaves the task on that step, with a notice. `optional` on a step, stored with the other factory fields, restricts it to the tasks sent there. Workflows without a person's step behave as before. |
| `canvas` | Design canvas of a project | A project names its live design canvas, and a studio may have its own (`core/design-canvas`, `views/projects/components/design-canvas-dialog.tsx`). It is a `design_canvas` project resource, named in the agent brief. A repository of the project names the file that holds its design rules (`design_file`, `DESIGN.md` by default). |
| `task-chat` | Chat of a task | A task read as one conversation (`views/task-chat`, exported as `TaskChat`): comments, runs, questions, steps and verdicts in the order they happened, a box that writes to the agent holding the step and carries the live context, and the step's decision. A past step is one line: its name, who held it and how long agents worked; a run that said nothing is left out. It is built from the task page's and the chat's own pieces, which it opens up: comment menu and forms, tool lines, run stop, quick actions. The Studio page mounts it. `apps/desktop/src/renderer/src/fork/task-chat-harness` shows it alone on synthetic data. |
| `live-context` | Live context in the chat composer | A surface beside a chat passes what is selected there (`liveContext`); the composer shows it as a removable pill and puts one link line ahead of each message (`views/chat/components/chat-live-context.tsx`), in a chat and in the task's comment box. |
| `task-view` | Step views and task sheet | A workflow step says what the centre of a studio shows (`view`: document, changes, criteria, preview, review or release, stored with the other factory fields and edited in the step editor). The views and the task sheet are components the desktop frame mounts (`views/window/task-view`, `TaskCentre`); `apps/desktop/test/task-view-harness` shows them on synthetic data. Linear and GitHub chips and the embedded page come from the desktop app through the issue code bridge. |
| `cases` | What a run tried | Beside the criteria, a run records the cases it tried, those that block and what bothers (`multica issue case`, `kind` and `blocking` of `issue_verdict`, migration 1136); `running` names the criterion being checked. The steps with a criteria, preview or review view show them, and the agents' brief says how to write them. In the same places: the one sentence a review opens on (metadata `user_change`), the section customers will read (`customers`), and what a repository declares of an environment (`alone`, `data`). A merge reads the same lines (`core/issues/criteria-stand.ts`): the server's verdicts once an agent gave one there, else the tables of its comments, never both; a person has the last word on a line in either case; every criterion needs a pass, and a case that failed and blocks holds it too. |
| `run-model` | The model of a step, a lane and a task | One setting (tool, model, effort, ordered backups, what to do when none can run) on a task, a step in one lane or a step; the closest wins as a whole and the agent's own comes last (`server/internal/modelsetting`, migration 1113). The server resolves it at claim and copies it onto the run; the daemon tries it with its backup code (`run-model-v1`), and an older one keeps the agent's model and the run says so. A run can wait for its plan or hold the task for a person, and a workflow can have its checks run on another model than the one that wrote the code. Screens in `views/model-setting`; `apps/desktop/test/model-harness` shows them on synthetic data. |
| `delivery` | Versions and passing a task on | One dialog passes a task to another studio of its project with the contract it leaves with, and another goes back with a question; the task menu, its sheet and the chat's decision open them. On the last step of a studio that another follows, the main button names that next studio, and finishing the task there is a choice of the dialog. A project's repositories name the roads a version can take (`release_roads`) and its settings the studio that holds versions. From there a version is prepared as one task, its step view says where it is on its road, and the map says how far the first branch is ahead. Screens are in `views/delivery`, state in `core/delivery`, and only `core/delivery/client.ts` calls the server; a server without these endpoints offers nothing. `apps/desktop/test/delivery-harness` shows them on synthetic data. |
| `task-frame` | Step bar, task strip and trail | For any task, the steps of its workflow with its lane, returns and holder; the open tasks of one studio of one project; the project's studios beside a task's title (`core/factory/task-steps.ts`, `views/window/task-frame`). The frame of the desktop app mounts them; `apps/desktop/test/task-frame-harness` shows them on synthetic data. |
| `studio-page` | A studio with a task in hand | In the Studio frame a task of a studio opens at its usual address inside that studio: its line, its steps, its chat, one viewer and the studio's other tasks (`desktop/src/renderer/src/fork/studio`, `views/window/studio-task`, `core/window/studio-store.ts`). A rail chooses what the viewer shows: the step's view, the task sheet, or the task's changes, folder, page and terminal. A tool stays open for the studio's next task, and gives way to the step's view in another studio. What settles a task is in the header and in the chat, never in the viewer. The lit studio's color is the frame's accent (`--studio-accent`, `packages/ui/styles/place.css`). The chat can take the whole room, and a page is read large with the agent in a bar over it. A step whose pull request is open ends with its merge. `?page=task` is the task's page as elsewhere; a task in no studio, and the other frame, keep it too. A studio's map is shown alone (`views/factory/studio-map.tsx`): zones on the left, steps in rows, lanes above with their counts (`plain` in `factory/layout.ts`, `factory-map.tsx`, `step-card.tsx`), and a header with the audit, the editor and a new task; board, lists and measures stay on the factory page. What was still contested when a task arrived stands over its work (`views/delivery/task-links.tsx`), and the header makes the tasks of an audit (`views/dossier/findings.tsx`). |
| `automations` | Automations that open tasks only from what they find | A third execution mode, `findings` (migrations 1116 to 1119): the agent reports findings with `multica autopilot finding add`, and the server opens, completes or escalates one task per key, up to a limit. Tasks are born in a chosen studio and lane, checked when saved and when used; events of the app can start a run; an agent can prepare a draft from words. The Studio frame shows it at `/autopilots` (`desktop/src/renderer/src/fork/studio/automations-route.tsx`); the page is a component (`views/window/automations`); `apps/desktop/test/automations-harness` shows it on synthetic data. A run that found nothing says so, a time zone with the same clock as the computer is not named, and a new automation begins with the agent of the person's last one, or the project lead. |
| `pages` | Pipeline, Inbox and Issues pages | Three pages of the Studio frame. `PipelinePage` (`views/window/pipeline`) draws a project's open tasks as tracks or columns over its studios, inside `IssueSurface` so that saved views, filters and the plain list stay. `StudioInbox` (`views/window/inbox`) reads one decision at a time from the list the dock and the home count, in which one release or one pull request for several tasks is one decision. `StudioIssues` (`fork/tracker/studio-issues.tsx`) is the Issues page with the studio a task starts in. `apps/desktop/test/pages-harness` shows them on synthetic data. The box under an issue says what the issue is and where it starts when its tracker labels name a starting point (`core/factory/ticket-kind.ts`, `labels` of a starting point), and the switch for taking it keeps the last choice. |
| `dossier` | Starting points, dossiers and audits | A workflow says how its tasks begin (`starting_points`, kept with the other factory fields, edited in the factory editor and the CLI): name, questions, lane, sections, and areas for an audit. A start screen (`StudioStart`) makes one task of a message (`request_key`). The dossier is the task's description in sections with stable keys (`core/dossier`, `server/internal/dossier`), shown by the step view `dossier` (`views/dossier`) and written one section at a time over the version read (`/api/issues/{id}/dossier`, `multica issue dossier`); revisions name their author (migration 1131). Sections of files read (`code`) and of linked boxes (`diagram`) stay Markdown lists (`core/dossier/kinds.ts`, `views/dossier/diagram.tsx`). An objection to a section is a quoted line in it (`core/dossier/objections.ts`, `server/internal/dossier/objection.go`), and the open ones go into the contract of a passed task. An agent answers a person's objection (`> Answer **Name**: …`, mode `answer`) and cannot settle or drop it: who made it is read from the description's revisions, never from the line, and counts as a person when they cannot tell (`server/internal/handler/person_objections.go`, called where an agent's description is written: `issue_dossier.go`, `issue.go`, `issue_description_collab.go`). What passing a task does is edited beside the starting points (`views/factory/passing-fields.tsx`). The decision at its end and the tasks made of findings go through `core/delivery`, the one door to the engine. `apps/desktop/test/task-view-harness` shows it all on synthetic data. |
| `canvas-live` | Live design canvas, actions and design documents | Adds the `canvas` step view kind, an isolated persistent webview pool (`persist:multica-design-canvas`, max 2 LRU, hidden not unmounted) with a single allow-listed main-process API client (`apps/desktop/src/main/fork/design-canvas-client.ts`), live selection context for task chat, frame notes and two-phase approval actions, and the design documents view: screens, design system, where it is written, proposed rules and what the next studio receives (`views/window/task-view/{canvas-*,design-blocks}.tsx`). In the Studio frame its actions stand in the header, and its host in `components/desktop-layout.tsx`, the only place that mounts it. On the last step of a studio that another follows, approving moves nothing: it opens the dialog that passes the task on, which is the main button once the frame is approved. A document step that comes after a canvas step shows the design documents. Passing the task on starts on the studio that follows, with the approved screens as links and what the others lack (`use-design-handoff.ts`); what is still contested stands in amber there and in the task's links. |
| `step-names` | A step's own name and icon | A step carries a name and an icon that count inside its workflow only (`name`, `icon`, kept with the other factory fields, edited in the step editor and the CLI), and a lane its own letter (`letter`). One helper decides on each side: `Definition.StepName` in `server/internal/issueworkflow/factory.go`, `stepName`/`stepLook` in `core/factory/step-name.ts`, read by components through `views/issues/utils/step-label.ts`. Lists outside a workflow keep the name of the status. The start screen's message box has the model chip, whose choice is created with the task (`start.model_settings`). |

## Shared files

| File | Features |
| --- | --- |
| `.github/ci-paths.json` | dossier |
| `CLI_AND_DAEMON.md` | runtime-truth, vibe, automations |
| `README.ja.md` | history |
| `README.md` | history |
| `README.pt-BR.md` | history |
| `README.zh.md` | history |
| `SELF_HOSTING.md` | runtime-truth, vibe |
| `apps/desktop/.gitignore` | workbench |
| `apps/desktop/electron.vite.config.ts` | annotate, workbench |
| `apps/desktop/eslint.config.mjs` | workbench |
| `apps/desktop/package.json` | annotate, workbench |
| `apps/desktop/scripts/dev.mjs` | workbench |
| `apps/desktop/scripts/package-cli.test.mjs` | workbench |
| `apps/desktop/scripts/package.mjs` | workbench |
| `apps/desktop/src/main/daemon-manager.ts` | promises |
| `apps/desktop/src/main/main-app.ts` | annotate, runfiles, workbench, external, chat, pulls, window, canvas-live |
| `apps/desktop/src/main/renderer-web-preferences.ts` | annotate |
| `apps/desktop/src/main/window-foreground.test.ts` | workbench |
| `apps/desktop/src/main/window-foreground.ts` | workbench |
| `apps/desktop/src/preload/index.d.ts` | annotate, runfiles, workbench, window, canvas-live |
| `apps/desktop/src/preload/index.ts` | annotate, runfiles, workbench, window, canvas-live |
| `apps/desktop/src/renderer/src/App.tsx` | tabs, window |
| `apps/desktop/src/renderer/src/components/daemon-settings-tab.tsx` | settings |
| `apps/desktop/src/renderer/src/components/desktop-layout-v1.test.tsx` | diffs-pr, workbench, plan, window, canvas-live |
| `apps/desktop/src/renderer/src/components/desktop-layout.search-workspace.test.tsx` | diffs-pr, workbench, plan |
| `apps/desktop/src/renderer/src/components/desktop-layout.test.tsx` | diffs-pr, workbench, plan, window, canvas-live |
| `apps/desktop/src/renderer/src/components/desktop-layout.tsx` | diffs-pr, workbench, plan, window, studio-page, canvas-live |
| `apps/desktop/src/renderer/src/components/desktop-layout.workspace-gate.test.tsx` | diffs-pr, workbench, plan, window, canvas-live |
| `apps/desktop/src/renderer/src/components/document-title-sync.test.tsx` | window |
| `apps/desktop/src/renderer/src/components/entity-window.test.tsx` | canvas-live |
| `apps/desktop/src/renderer/src/components/entity-window.tsx` | canvas-live |
| `apps/desktop/src/renderer/src/components/issue-window.test.tsx` | canvas-live |
| `apps/desktop/src/renderer/src/components/tab-bar.test.tsx` | tabs, ux |
| `apps/desktop/src/renderer/src/components/tab-bar.tsx` | workbench, tabs, ux, window |
| `apps/desktop/src/renderer/src/components/workspace-route-layout.test.tsx` | annotate, runfiles |
| `apps/desktop/src/renderer/src/globals.css` | look, model, window, first |
| `apps/desktop/src/renderer/src/hooks/use-tab-selection-shortcut.ts` | window |
| `apps/desktop/src/renderer/src/main.tsx` | workbench, external |
| `apps/desktop/src/renderer/src/pages/inbox-page.tsx` | pages |
| `apps/desktop/src/renderer/src/pages/issue-detail-page.test.tsx` | ux |
| `apps/desktop/src/renderer/src/pages/issue-detail-page.tsx` | annotate, ux |
| `apps/desktop/src/renderer/src/pages/project-detail-page.tsx` | window |
| `apps/desktop/src/renderer/src/platform/issue-view-tabs.tsx` | tabs |
| `apps/desktop/src/renderer/src/platform/navigation.test.tsx` | tabs |
| `apps/desktop/src/renderer/src/platform/navigation.tsx` | tabs, window |
| `apps/desktop/src/renderer/src/platform/project-view-switch.test.tsx` | window |
| `apps/desktop/src/renderer/src/platform/workspace-window-bridge.tsx` | window |
| `apps/desktop/src/renderer/src/routes.tsx` | diffs-pr, annotate, workbench, external, chat, plan, factory, queue, window, studio-page, automations, pages |
| `apps/desktop/src/renderer/src/stores/issue-tabs.test.ts` | window |
| `apps/desktop/src/renderer/src/stores/issue-tabs.ts` | tabs, window |
| `apps/desktop/src/renderer/src/stores/tab-store.test.ts` | ux |
| `apps/desktop/src/renderer/src/stores/tab-store.ts` | annotate, tabs, ux, window |
| `apps/desktop/src/shared/daemon-types.ts` | settings |
| `apps/desktop/tsconfig.node.json` | annotate |
| `apps/desktop/tsconfig.web.json` | annotate |
| `apps/desktop/vitest.config.ts` | annotate |
| `apps/docs/components/demos/provider-picker-tools.ts` | runtime-truth, vibe |
| `apps/docs/content/docs/*` | diffs-pr, annotate, envs, history, runfiles, factory, lights, window, canvas, automations, dossier |
| `apps/docs/content/docs/chat.fr.mdx` | discussion |
| `apps/docs/content/docs/chat.ja.mdx` | discussion |
| `apps/docs/content/docs/chat.ko.mdx` | discussion |
| `apps/docs/content/docs/chat.mdx` | discussion |
| `apps/docs/content/docs/chat.pt-BR.mdx` | discussion |
| `apps/docs/content/docs/chat.zh-Hant.mdx` | discussion |
| `apps/docs/content/docs/chat.zh.mdx` | discussion |
| `apps/docs/content/docs/cli.fr.mdx` | handoffs |
| `apps/docs/content/docs/cli.ja.mdx` | handoffs |
| `apps/docs/content/docs/cli.ko.mdx` | handoffs |
| `apps/docs/content/docs/cli.mdx` | handoffs |
| `apps/docs/content/docs/cli.pt-BR.mdx` | handoffs |
| `apps/docs/content/docs/cli.zh-Hant.mdx` | handoffs |
| `apps/docs/content/docs/cli.zh.mdx` | handoffs |
| `apps/docs/content/docs/environments.fr.mdx` | cases |
| `apps/docs/content/docs/environments.ja.mdx` | cases |
| `apps/docs/content/docs/environments.ko.mdx` | cases |
| `apps/docs/content/docs/environments.mdx` | cases |
| `apps/docs/content/docs/environments.pt-BR.mdx` | cases |
| `apps/docs/content/docs/environments.zh-Hant.mdx` | cases |
| `apps/docs/content/docs/environments.zh.mdx` | cases |
| `apps/docs/content/docs/workflows.fr.mdx` | person-steps, step-names, factory, dossier, step-words |
| `apps/docs/content/docs/workflows.ja.mdx` | person-steps, step-names, factory, dossier, step-words |
| `apps/docs/content/docs/workflows.ko.mdx` | person-steps, step-names, factory, dossier, step-words |
| `apps/docs/content/docs/workflows.mdx` | person-steps, step-names, factory, dossier, step-words |
| `apps/docs/content/docs/workflows.pt-BR.mdx` | person-steps, step-names, factory, dossier, step-words |
| `apps/docs/content/docs/workflows.zh-Hant.mdx` | person-steps, step-names, factory, dossier, step-words |
| `apps/docs/content/docs/workflows.zh.mdx` | person-steps, step-names, factory, dossier, step-words |
| `apps/mobile/components/chat/chat-message-list.tsx` | chat |
| `apps/mobile/components/inbox/detail-label.tsx` | stalled, automations |
| `apps/mobile/components/ui/status-icon.tsx` | factory |
| `apps/mobile/lib/inbox-display.ts` | automations |
| `apps/mobile/locales/*/*.json` | stalled, automations |
| `apps/web/app/[workspaceSlug]/(dashboard)/inbox/page.tsx` | plan |
| `apps/web/app/[workspaceSlug]/(dashboard)/issues/page.tsx` | factory |
| `apps/web/app/globals.css` | look, model, first |
| `apps/web/features/landing/i18n/en.ts` | runtime-truth, vibe |
| `apps/web/features/landing/i18n/ja.ts` | runtime-truth, vibe |
| `apps/web/features/landing/i18n/ko.ts` | runtime-truth, vibe |
| `apps/web/features/landing/i18n/zh.ts` | runtime-truth, vibe |
| `apps/web/app/[workspaceSlug]/(dashboard)/usage/page.tsx` | factory |
| `package.json` | window |
| `knip.jsonc` | task-frame, task-view, automations, run-model, delivery, pages, task-chat |
| `e2e/perf/agent-recent-work.spec.ts` | window |
| `packages/core/agents/draft.ts` | lights |
| `packages/core/agents/index.ts` | fallback |
| `packages/core/agents/mcp-support.ts` | vibe |
| `packages/core/agents/stored-draft.ts` | lights |
| `packages/core/agents/use-workspace-agent-availability.ts` | ux |
| `packages/core/api/client.test.ts` | diffs-pr, runfiles |
| `packages/core/api/client.ts` | diffs-pr, annotate, runfiles, external, branch, pulls, window, factory, discussion, plan, pipeline, canvas, handoffs, automations, run-model, dossier |
| `packages/core/api/schemas.ts` | diffs-pr, branch, pulls, runtime-truth, factory, window, discussion, plan, pipeline, canvas, task-view, handoffs, automations, run-model, person-steps, dossier, step-names, step-words |
| `packages/core/appearance/built-in-themes.ts` | look |
| `packages/core/appearance/index.test.ts` | look |
| `packages/core/appearance/index.ts` | look |
| `packages/core/chat/index.ts` | chat |
| `packages/core/chat/mutations.ts` | discussion |
| `packages/core/chat/queries.ts` | pulls, discussion |
| `packages/core/config/index.ts` | discussion, run-model |
| `packages/core/diagnostics/diagnostic-context.test.ts` | external |
| `packages/core/diagnostics/diagnostic-context.ts` | window |
| `packages/core/drafts/register-all-drafts.ts` | discussion |
| `packages/core/drafts/reply-annotation.test.ts` | runfiles |
| `packages/core/drafts/reply-annotation.ts` | runfiles |
| `packages/core/github/queries.ts` | diffs-pr |
| `packages/core/inbox/filters.ts` | stalled |
| `packages/core/issue-workflows/hooks.ts` | pipeline |
| `packages/core/issue-workflows/index.ts` | pipeline |
| `packages/core/issue-workflows/mutations.ts` | pipeline |
| `packages/core/issue-workflows/queries.ts` | pipeline |
| `packages/core/issues/delete-cache.test.ts` | factory |
| `packages/core/issues/delete-cache.ts` | factory |
| `packages/core/issues/stores/comment-draft-store.ts` | runfiles |
| `packages/core/issues/stores/issue-sidebar-sections-persistence.test.ts` | window |
| `packages/core/issues/stores/issue-sidebar-sections-store.ts` | window |
| `packages/core/modals/store.ts` | window, delivery |
| `packages/core/package.json` | runfiles, external, chat, plan, tabs, branch, pulls, window, first, factory, queue, discussion, canvas, task-frame, task-view, automations, run-model, pages, delivery, dossier, canvas-live, step-names |
| `packages/core/paths/paths.test.ts` | factory |
| `packages/core/paths/paths.ts` | external, chat, factory, window |
| `packages/core/paths/route-icons.ts` | annotate, workbench, external, plan, window |
| `packages/core/paths/spaces.test.ts` | annotate |
| `packages/core/paths/spaces.ts` | window |
| `packages/core/paths/tab-presentation.test.ts` | workbench, plan |
| `packages/core/paths/tab-presentation.ts` | diffs-pr, workbench, external, chat, plan |
| `packages/core/paths/tab-subject.test.ts` | chat, plan |
| `packages/core/paths/tab-subject.ts` | diffs-pr, workbench, external, chat, plan, window |
| `packages/core/platform/auth-initializer.tsx` | discussion, run-model |
| `packages/core/platform/core-provider.tsx` | factory |
| `packages/core/realtime/index.ts` | task-chat |
| `packages/core/realtime/use-realtime-sync-task-messages.test.tsx` | runfiles |
| `packages/core/realtime/use-realtime-sync.ts` | runfiles, pulls, window, factory, discussion |
| `packages/core/runtimes/display.ts` | vibe |
| `packages/core/runtimes/rate-limits.test.ts` | runtime-truth |
| `packages/core/runtimes/rate-limits.ts` | runtime-truth, vibe |
| `packages/core/shortcuts/definitions.ts` | enter |
| `packages/core/shortcuts/index.ts` | enter |
| `packages/core/shortcuts/store.test.ts` | enter |
| `packages/core/shortcuts/store.ts` | enter |
| `packages/core/types/agent.ts` | runtime-truth, vibe, lights, run-model |
| `packages/core/types/api.ts` | pipeline, dossier, step-names |
| `packages/core/types/autopilot.ts` | automations |
| `packages/core/types/chat.ts` | branch, chat, factory, window, discussion |
| `packages/core/types/environment.ts` | cases |
| `packages/core/types/events.ts` | window, dossier |
| `packages/core/types/github.ts` | diffs-pr |
| `packages/core/types/inbox.ts` | stalled, automations |
| `packages/core/types/index.ts` | diffs-pr, branch, factory, lights, discussion, pipeline, canvas, handoffs, automations, run-model, dossier |
| `packages/core/types/issue-status.ts` | factory |
| `packages/core/types/issue-workflow.ts` | factory, pipeline, run-model, dossier, step-names |
| `packages/core/types/issue.ts` | factory, automations |
| `packages/core/types/project.ts` | factory, pipeline, canvas, handoffs, canvas-live, step-names |
| `packages/ui/components/common/actor-avatar.tsx` | lights |
| `packages/ui/components/common/file-upload-button.tsx` | task-chat |
| `packages/ui/components/common/reaction-bar.tsx` | ux |
| `packages/ui/components/ui/context-menu.tsx` | factory |
| `packages/ui/docs/motion.md` | look, pulls, model |
| `packages/ui/docs/motion.zh.md` | look, pulls, model |
| `packages/ui/icons/drawings/drawings.mjs` | runfiles, workbench, external, factory |
| `packages/ui/icons/glyphs.ts` | runfiles, workbench, external, factory |
| `packages/ui/icons/index.ts` | runfiles, factory |
| `packages/ui/package.json` | look, model, window, first, lights |
| `packages/views/agents/components/agent-activity-hover-content.tsx` | window |
| `packages/views/agents/components/agent-advanced-settings.test.tsx` | fallback |
| `packages/views/agents/components/agent-advanced-settings.tsx` | fallback |
| `packages/views/agents/components/agent-detail-inspector.tsx` | lights |
| `packages/views/agents/components/agents-page.tsx` | window |
| `packages/views/agents/components/inspector/model-capability.test.ts` | runtime-truth |
| `packages/views/agents/components/inspector/model-capability.ts` | runtime-truth |
| `packages/views/agents/components/inspector/model-change-cleanup.test.ts` | runtime-truth |
| `packages/views/agents/components/inspector/model-change-cleanup.ts` | runtime-truth |
| `packages/views/agents/components/inspector/model-picker.tsx` | fallback |
| `packages/views/agents/components/inspector/thinking-picker.test.tsx` | runtime-truth |
| `packages/views/agents/components/inspector/thinking-picker.tsx` | runtime-truth |
| `packages/views/agents/components/inspector/thinking-prop-row.test.tsx` | runtime-truth |
| `packages/views/agents/components/inspector/thinking-prop-row.tsx` | chat, runtime-truth |
| `packages/views/agents/components/tabs/activity-tab.test.ts` | window |
| `packages/views/agents/components/tabs/activity-tab.tsx` | runfiles, window |
| `packages/views/agents/components/tabs/runtime-config-tab.tsx` | fallback |
| `packages/views/agents/create/agent-configuration-panel.tsx` | lights |
| `packages/views/autopilots/components/automation-time.ts` | automations |
| `packages/views/autopilots/components/autopilot-detail-page.test.tsx` | ux, window |
| `packages/views/autopilots/components/autopilot-detail-page.tsx` | ux, automations |
| `packages/views/autopilots/components/autopilot-dialog.tsx` | automations |
| `packages/views/autopilots/components/autopilot-list-toolbar.tsx` | automations |
| `packages/views/autopilots/components/autopilots-page.tsx` | automations |
| `packages/views/autopilots/components/routine-summary.test.tsx` | automations |
| `packages/views/autopilots/components/routine-summary.ts` | automations |
| `packages/views/autopilots/components/v1-routines.tsx` | automations |
| `packages/views/chat/chat-page.test.tsx` | chat, first, discussion |
| `packages/views/chat/chat-page.tsx` | chat, branch, first, queue, discussion |
| `packages/views/chat/components/chat-automation-button.test.tsx` | chat |
| `packages/views/chat/components/chat-automation-button.tsx` | chat |
| `packages/views/chat/components/chat-column.ts` | chat |
| `packages/views/chat/components/chat-conversation-body.test.tsx` | ux |
| `packages/views/chat/components/chat-conversation-body.tsx` | chat, ux, pulls, first, discussion, live-context |
| `packages/views/chat/components/chat-conversation-integration.test.tsx` | enter |
| `packages/views/chat/components/chat-empty-state.tsx` | discussion |
| `packages/views/chat/components/chat-empty-state.test.tsx` | discussion |
| `packages/views/chat/components/chat-input-upload-unmount.test.tsx` | chat |
| `packages/views/chat/components/chat-input.test.tsx` | enter, discussion, live-context |
| `packages/views/chat/components/chat-input.tsx` | chat, enter, first, model, discussion, live-context, task-chat |
| `packages/views/chat/components/chat-message-list.test.tsx` | calls, chat |
| `packages/views/chat/components/chat-message-list.tsx` | chat, ux, branch, pulls, first, discussion |
| `packages/views/chat/components/chat-session-header.tsx` | chat, discussion |
| `packages/views/chat/components/chat-smoothness.test.tsx` | discussion |
| `packages/views/chat/components/chat-thinking-stream.test.tsx` | calls |
| `packages/views/chat/components/chat-thinking-stream.tsx` | calls, chat, first, task-chat |
| `packages/views/chat/components/chat-thread-list.tsx` | chat |
| `packages/views/chat/components/chat-turn-minimap.tsx` | ux |
| `packages/views/chat/components/chat-virtual-list.tsx` | chat |
| `packages/views/chat/components/chat-wakeups.test.tsx` | chat |
| `packages/views/chat/components/chat-wakeups.tsx` | chat |
| `packages/views/chat/components/chat-window-messages.tsx` | ux |
| `packages/views/chat/components/chat-window.tsx` | branch |
| `packages/views/chat/components/conversation-starter-list.tsx` | discussion |
| `packages/views/chat/components/use-chat-annotations.ts` | chat |
| `packages/views/chat/components/use-chat-controller.test.tsx` | chat, discussion |
| `packages/views/chat/components/use-chat-controller.ts` | chat, discussion |
| `packages/views/chat/components/use-chat-controller.v1-sidebar.test.tsx` | discussion |
| `packages/views/chat/components/use-chat-controller.workspace.test.tsx` | discussion |
| `packages/views/chat/components/use-chat-conversation.ts` | ux |
| `packages/views/chat/components/use-chat-focus-redirect.test.tsx` | model |
| `packages/views/chat/components/use-chat-focus-redirect.ts` | model |
| `packages/views/chat/lib/format.ts` | discussion |
| `packages/views/chat/lib/thinking-steps.test.ts` | calls |
| `packages/views/chat/lib/thinking-steps.ts` | calls |
| `packages/views/common/actor-avatar.tsx` | look, lights |
| `packages/views/common/segmented-toggle.tsx` | window |
| `packages/views/common/task-transcript/agent-transcript-dialog.test.tsx` | calls, runfiles |
| `packages/views/common/task-transcript/agent-transcript-dialog.tsx` | calls, runfiles, window |
| `packages/views/common/task-transcript/build-steps.test.ts` | calls |
| `packages/views/common/task-transcript/build-steps.ts` | calls |
| `packages/views/common/task-transcript/build-timeline.test.ts` | calls |
| `packages/views/common/task-transcript/build-timeline.ts` | calls |
| `packages/views/common/task-transcript/run-outcome.test.ts` | runfiles |
| `packages/views/common/task-transcript/run-outcome.ts` | runfiles |
| `packages/views/common/task-transcript/tool-details-hidden.tsx` | calls |
| `packages/views/common/task-transcript/transcript-button.test.tsx` | window |
| `packages/views/common/task-transcript/transcript-button.tsx` | window |
| `packages/views/common/task-transcript/waterfall.ts` | window |
| `packages/views/common/use-now.ts` | window |
| `packages/views/dashboard/components/dashboard-page.tsx` | window, factory |
| `packages/views/dashboard/components/dashboard-shared.tsx` | factory |
| `packages/views/dashboard/components/leaderboard.tsx` | factory |
| `packages/views/dashboard/components/usage-trend-card.tsx` | factory |
| `packages/views/dashboard/index.ts` | factory |
| `packages/views/docs/components/doc-history-page.test.tsx` | ux |
| `packages/views/docs/components/doc-history-page.tsx` | ux |
| `packages/views/docs/components/doc-not-found.test.tsx` | ux |
| `packages/views/docs/components/doc-page.test.tsx` | window |
| `packages/views/docs/components/doc-page.tsx` | ux |
| `packages/views/docs/components/docs-home-page.tsx` | window |
| `packages/views/editor/attachment.tsx` | chat |
| `packages/views/editor/content-editor.tsx` | chat, enter, step-words |
| `packages/views/editor/dynamic-block.tsx` | chat |
| `packages/views/editor/extensions/file-upload.ts` | chat |
| `packages/views/editor/extensions/index.ts` | chat, enter, dossier, step-words |
| `packages/views/editor/extensions/slash-command-suggestion.tsx` | chat |
| `packages/views/editor/extensions/submit-shortcut.test.ts` | enter |
| `packages/views/editor/extensions/submit-shortcut.ts` | enter |
| `packages/views/editor/html-block-preview.tsx` | chat |
| `packages/views/editor/index.ts` | workbench |
| `packages/views/editor/mermaid-diagram.tsx` | window |
| `packages/views/editor/styles/prose.css` | task-chat, step-words |
| `packages/views/editor/styles/shell.css` | chat |
| `packages/views/editor/utils/html-block-document.test.ts` | chat |
| `packages/views/editor/utils/html-block-document.ts` | chat |
| `packages/views/extensions/index.ts` | workbench, external |
| `packages/views/i18n/resources-types.ts` | workbench, plan, window, first, factory, queue, task-chat, automations, delivery, dossier |
| `packages/views/inbox/components/inbox-detail-label.tsx` | stalled, automations |
| `packages/views/inbox/components/inbox-page-query.test.tsx` | plan |
| `packages/views/inbox/components/inbox-page.test.tsx` | plan |
| `packages/views/inbox/components/inbox-page.tsx` | annotate, plan, automations |
| `packages/views/inbox/components/inbox-view.ts` | plan |
| `packages/views/inbox/components/v1-inbox-sections.ts` | stalled, automations |
| `packages/views/issue-views/view-header.tsx` | window |
| `packages/views/issues/actions/__tests__/issue-actions-menu.test.tsx` | factory |
| `packages/views/issues/actions/issue-actions-context-menu.tsx` | factory |
| `packages/views/issues/actions/issue-actions-dropdown.tsx` | annotate |
| `packages/views/issues/actions/issue-actions-menu-items.tsx` | annotate, factory, delivery |
| `packages/views/issues/components/agent-question-card.tsx` | studio-page |
| `packages/views/issues/components/annotation-composer.tsx` | runfiles |
| `packages/views/issues/components/board-card.tsx` | window, queue |
| `packages/views/issues/components/board-column.tsx` | ux, window |
| `packages/views/issues/components/board-view-project-grouping.test.tsx` | ux |
| `packages/views/issues/components/board-view.tsx` | ux, window |
| `packages/views/issues/components/comment-card.tsx` | task-chat |
| `packages/views/issues/components/comment-composers.test.tsx` | annotate, runfiles |
| `packages/views/issues/components/comment-input.tsx` | annotate, runfiles, window, task-chat, run-model |
| `packages/views/issues/components/composer-focus.ts` | runfiles |
| `packages/views/issues/components/composer-frame.tsx` | task-chat |
| `packages/views/issues/components/create-run-hint.tsx` | queue |
| `packages/views/issues/components/deliverables/deliverables-section.tsx` | window |
| `packages/views/issues/components/execution-log-section.test.tsx` | window |
| `packages/views/issues/components/execution-log-section.tsx` | window, run-model |
| `packages/views/issues/components/find-bar.tsx` | chat |
| `packages/views/issues/components/index.ts` | external, studio-page |
| `packages/views/issues/components/inline-comment-run-header-lazy.test.tsx` | window |
| `packages/views/issues/components/inline-comment-run.focus.test.tsx` | window |
| `packages/views/issues/components/inline-comment-run.test.tsx` | calls, window |
| `packages/views/issues/components/inline-comment-run.tsx` | calls, window, task-chat |
| `packages/views/issues/components/issue-agent-header-chip.focus.test.tsx` | window |
| `packages/views/issues/components/issue-agent-header-chip.test.tsx` | window |
| `packages/views/issues/components/issue-agent-header-chip.tsx` | queue, window |
| `packages/views/issues/components/issue-apps-section.tsx` | window |
| `packages/views/issues/components/issue-blockers.tsx` | window |
| `packages/views/issues/components/issue-detail-route.tsx` | annotate |
| `packages/views/issues/components/issue-detail.comment-navigation.test.tsx` | window |
| `packages/views/issues/components/issue-detail.inbox.test.tsx` | window |
| `packages/views/issues/components/issue-detail.subscriptions.test.tsx` | runfiles |
| `packages/views/issues/components/issue-detail.test.tsx` | history |
| `packages/views/issues/components/issue-detail.tsx` | annotate, history, external, ux, window, queue, task-view, step-names, step-words |
| `packages/views/issues/components/issue-environments-section.test.tsx` | workbench |
| `packages/views/issues/components/issue-environments-section.tsx` | workbench, window |
| `packages/views/issues/components/issue-runs-cumulative-chart.tsx` | window |
| `packages/views/issues/components/issue-runs-dialog.test.tsx` | window |
| `packages/views/issues/components/issue-runs-dialog.tsx` | window |
| `packages/views/issues/components/issue-sidebar-settings.tsx` | window |
| `packages/views/issues/components/issues-page.test.tsx` | window |
| `packages/views/issues/components/list-row.tsx` | factory |
| `packages/views/issues/components/metadata-section.tsx` | window |
| `packages/views/issues/components/pickers/status-picker.tsx` | pipeline, step-names |
| `packages/views/issues/components/pull-request-list.test.tsx` | diffs-pr, workbench, external |
| `packages/views/issues/components/pull-request-list.tsx` | diffs-pr, ux |
| `packages/views/issues/components/pull-requests-section.tsx` | diffs-pr, window |
| `packages/views/issues/components/quick-actions-section.tsx` | window, task-chat |
| `packages/views/issues/components/reply-annotations.tsx` | runfiles |
| `packages/views/issues/components/reply-input.tsx` | runfiles |
| `packages/views/issues/components/retry-run-button.tsx` | window |
| `packages/views/issues/components/status-icon.test.tsx` | factory |
| `packages/views/issues/components/status-icon.tsx` | factory |
| `packages/views/issues/components/task-run-labels.test.ts` | runfiles |
| `packages/views/issues/components/task-run-labels.ts` | runfiles |
| `packages/views/issues/components/thread-minimap.test.tsx` | runfiles |
| `packages/views/issues/components/thread-minimap.tsx` | runfiles |
| `packages/views/issues/components/use-comment-annotations.tsx` | chat |
| `packages/views/issues/components/wakeups-section.test.tsx` | window |
| `packages/views/issues/components/wakeups-section.tsx` | window |
| `packages/views/issues/hooks/use-in-page-find.ts` | window |
| `packages/views/issues/surface/issue-surface.test.tsx` | window |
| `packages/views/issues/surface/issue-surface.tsx` | factory, window, pages |
| `packages/views/issues/utils/scroll-to-timeline-comment.ts` | window |
| `packages/views/issues/utils/status-options.ts` | pipeline, step-names |
| `packages/views/layout-tour/layout-tour.test.tsx` | window |
| `packages/views/layout/account-menu.tsx` | window |
| `packages/views/layout/app-rail.test.tsx` | window |
| `packages/views/layout/breadcrumb-header.tsx` | chat, ux, window |
| `packages/views/layout/feature-intro.tsx` | window |
| `packages/views/layout/global-actions.test.tsx` | tabs |
| `packages/views/layout/global-actions.tsx` | tabs |
| `packages/views/layout/global-shortcuts.tsx` | tabs, ux |
| `packages/views/layout/index.ts` | annotate, window |
| `packages/views/layout/page-header.tsx` | window |
| `packages/views/layout/panels/autopilots-panel.tsx` | automations |
| `packages/views/layout/panels/inbox-section.test.tsx` | plan |
| `packages/views/layout/panels/team-panel.test.tsx` | window |
| `packages/views/layout/rail-workspaces.tsx` | window |
| `packages/views/layout/route-icon-components.tsx` | annotate, workbench, external, plan, window |
| `packages/views/layout/sidebar-project-menu.tsx` | window |
| `packages/views/layout/tab-presentation.test.tsx` | plan, ux |
| `packages/views/layout/tab-presentation.tsx` | diffs-pr, workbench, ux |
| `packages/views/layout/v1-settings-sidebar.tsx` | ux, window, settings |
| `packages/views/layout/v1-sidebar.test.tsx` | plan, window |
| `packages/views/layout/v1-sidebar.tsx` | external, plan, tabs, window |
| `packages/views/layout/workspace-presence-prefetch.tsx` | lights |
| `packages/views/common/use-dialog-return-focus.ts` | window |
| `packages/views/issues/components/autopilot-description-block.tsx` | automations |
| `packages/views/issues/components/comment-reply-actions.tsx` | step-names |
| `packages/views/issues/components/inbox-issue-actions.tsx` | step-names |
| `packages/views/issues/components/issue-standby-banner.tsx` | step-names |
| `packages/views/locales/*/*.json` | diffs-pr, annotate, calls, history, runfiles, stalled, fallback, chat, plan, tabs, ux, runtime-truth, factory, queue, window, task-frame, task-view, automations, run-model, dossier, canvas-live |
| `packages/views/locales/*/projects.json` | canvas |
| `packages/views/locales/en.ts` | workbench, plan, window, first, factory, queue, task-chat, automations, delivery, dossier |
| `packages/views/locales/en/agents.json` | window |
| `packages/views/locales/en/chat.json` | discussion, live-context |
| `packages/views/locales/en/issues.json` | pipeline |
| `packages/views/locales/en/search.json` | window |
| `packages/views/locales/en/settings.json` | enter, factory, window |
| `packages/views/locales/es.ts` | workbench, plan, window, first, factory, queue, task-chat, automations, delivery, dossier |
| `packages/views/locales/es/agents.json` | window |
| `packages/views/locales/es/chat.json` | discussion, live-context |
| `packages/views/locales/es/issues.json` | pipeline |
| `packages/views/locales/es/search.json` | window |
| `packages/views/locales/es/settings.json` | enter, factory, window |
| `packages/views/locales/fr.ts` | workbench, plan, window, first, factory, queue, task-chat, automations, delivery, dossier |
| `packages/views/locales/fr/agents.json` | window |
| `packages/views/locales/fr/chat.json` | discussion, live-context |
| `packages/views/locales/fr/issues.json` | pipeline |
| `packages/views/locales/fr/search.json` | window |
| `packages/views/locales/fr/settings.json` | enter, factory, window |
| `packages/views/locales/ja.ts` | workbench, plan, window, first, factory, queue, task-chat, automations, delivery, dossier |
| `packages/views/locales/ja/agents.json` | window |
| `packages/views/locales/ja/chat.json` | discussion, live-context |
| `packages/views/locales/ja/issues.json` | pipeline |
| `packages/views/locales/ja/search.json` | window |
| `packages/views/locales/ja/settings.json` | enter, factory, window |
| `packages/views/locales/ko.ts` | workbench, plan, window, first, factory, queue, task-chat, automations, delivery, dossier |
| `packages/views/locales/ko/agents.json` | window |
| `packages/views/locales/ko/chat.json` | discussion, live-context |
| `packages/views/locales/ko/issues.json` | pipeline |
| `packages/views/locales/ko/search.json` | window |
| `packages/views/locales/ko/settings.json` | enter, factory, window |
| `packages/views/locales/pt-BR.ts` | workbench, plan, window, first, factory, queue, task-chat, automations, delivery, dossier |
| `packages/views/locales/pt-BR/agents.json` | window |
| `packages/views/locales/pt-BR/chat.json` | discussion, live-context |
| `packages/views/locales/pt-BR/issues.json` | pipeline |
| `packages/views/locales/pt-BR/search.json` | window |
| `packages/views/locales/pt-BR/settings.json` | enter, factory, window |
| `packages/views/locales/ru.ts` | workbench, plan, window, first, factory, queue, task-chat, automations, delivery, dossier |
| `packages/views/locales/ru/agents.json` | window |
| `packages/views/locales/ru/chat.json` | discussion, live-context |
| `packages/views/locales/ru/issues.json` | pipeline |
| `packages/views/locales/ru/search.json` | window |
| `packages/views/locales/ru/settings.json` | enter, factory, window |
| `packages/views/locales/zh-Hans.ts` | workbench, plan, window, first, factory, queue, task-chat, automations, delivery, dossier |
| `packages/views/locales/zh-Hans/agents.json` | window |
| `packages/views/locales/zh-Hans/chat.json` | discussion, live-context |
| `packages/views/locales/zh-Hans/issues.json` | pipeline |
| `packages/views/locales/zh-Hans/search.json` | window |
| `packages/views/locales/zh-Hans/settings.json` | enter, factory, window |
| `packages/views/locales/zh-Hant.ts` | workbench, plan, window, first, factory, queue, task-chat, automations, delivery, dossier |
| `packages/views/locales/zh-Hant/agents.json` | window |
| `packages/views/locales/zh-Hant/chat.json` | discussion, live-context |
| `packages/views/locales/zh-Hant/issues.json` | pipeline |
| `packages/views/locales/zh-Hant/search.json` | window |
| `packages/views/locales/zh-Hant/settings.json` | enter, factory, window |
| `packages/views/modals/create-issue-dialog.tsx` | window |
| `packages/views/modals/create-issue.test.tsx` | queue, window, pipeline |
| `packages/views/modals/create-issue.tsx` | queue, window, pipeline |
| `packages/views/modals/create-project.tsx` | window |
| `packages/views/modals/issue-picker-modal.tsx` | window |
| `packages/views/modals/keyboard-shortcuts.test.tsx` | ux |
| `packages/views/modals/keyboard-shortcuts.tsx` | ux, enter, window |
| `packages/views/modals/quick-assignee-bar.tsx` | window |
| `packages/views/modals/registry.tsx` | window, delivery |
| `packages/views/navigation/types.ts` | tabs |
| `packages/views/package.json` | runfiles, workbench, external, chat, plan, pulls, window, factory, place, queue, task-chat, task-frame, task-view, studio-page, automations, run-model, pages, delivery, dossier, step-names |
| `packages/views/platform/index.ts` | diffs-pr, annotate, runfiles, workbench, external, task-view, canvas-live |
| `packages/views/plugins/plugin-panel-section.tsx` | window |
| `packages/views/projects/components/index.ts` | tabs, window |
| `packages/views/projects/components/plan/use-plan.ts` | pages |
| `packages/views/projects/components/project-detail.test.tsx` | ux |
| `packages/views/projects/components/project-detail.tsx` | ux |
| `packages/views/projects/components/project-lead-picker.tsx` | window |
| `packages/views/projects/components/project-properties.tsx` | window, pipeline |
| `packages/views/projects/components/project-resources-section.tsx` | factory, canvas, delivery, canvas-live |
| `packages/views/projects/components/project-row-actions.tsx` | window |
| `packages/views/projects/components/project-running-agents-pill.tsx` | window |
| `packages/views/projects/components/project-workbench-chat-r3.test.tsx` | chat |
| `packages/views/projects/components/project-workbench-overview.tsx` | pipeline |
| `packages/views/projects/components/project-workbench-peek-anchor.test.tsx` | window |
| `packages/views/projects/components/project-workbench.tsx` | plan, window, queue |
| `packages/views/projects/components/projects-page.tsx` | window |
| `packages/views/projects/components/workbench-storage.ts` | plan |
| `packages/views/rich-content/rich-content.tsx` | dossier |
| `packages/views/runtimes/components/machine-cli-section.test.tsx` | settings |
| `packages/views/runtimes/components/machine-cli-section.tsx` | settings |
| `packages/views/runtimes/components/provider-logo.tsx` | vibe |
| `packages/views/runtimes/components/rate-limit-section.tsx` | runtime-truth |
| `packages/views/runtimes/components/runtime-detail-page.test.tsx` | window |
| `packages/views/runtimes/components/runtime-detail-visibility.test.tsx` | window |
| `packages/views/runtimes/components/runtime-detail.tsx` | runtime-truth |
| `packages/views/runtimes/components/runtime-machines.ts` | fallback |
| `packages/views/runtimes/components/runtime-profile-catalog.ts` | vibe |
| `packages/views/runtimes/components/runtime-profiles-dialog.tsx` | settings |
| `packages/views/runtimes/components/runtime-quota-popover.test.tsx` | runtime-truth |
| `packages/views/runtimes/components/runtimes-intro.tsx` | window |
| `packages/views/runtimes/components/runtimes-page.test.tsx` | window |
| `packages/views/runtimes/components/runtimes-page.tsx` | window, settings |
| `packages/views/runtimes/components/update-section.test.tsx` | settings |
| `packages/views/runtimes/components/update-section.tsx` | settings |
| `packages/views/runtimes/index.ts` | window |
| `packages/views/search/commands/context-commands.tsx` | window |
| `packages/views/search/commands/global-commands.tsx` | tabs, window |
| `packages/views/search/footer.test.tsx` | window |
| `packages/views/search/footer.tsx` | ux |
| `packages/views/search/host-dialogs.tsx` | window |
| `packages/views/search/pages/other-pages.tsx` | window |
| `packages/views/search/pages/page-view.tsx` | window |
| `packages/views/search/root-view.tsx` | external, window |
| `packages/views/search/result-rows.tsx` | window |
| `packages/views/search/search-command.test.tsx` | window, settings |
| `packages/views/search/search-command.tsx` | window |
| `packages/views/search/types.ts` | window |
| `packages/views/search/use-root-model.ts` | external, window |
| `packages/views/settings/components/account-tab.tsx` | settings |
| `packages/views/settings/components/appearance-tab.test.tsx` | runfiles, look |
| `packages/views/settings/components/appearance-tab.tsx` | runfiles, window, first, settings |
| `packages/views/settings/components/code-tab.tsx` | settings |
| `packages/views/settings/components/git-identity-section.tsx` | settings |
| `packages/views/settings/components/issue-statuses-tab.test.tsx` | factory |
| `packages/views/settings/components/issue-statuses-tab.tsx` | factory |
| `packages/views/settings/components/keyboard-shortcuts-tab.test.tsx` | plan |
| `packages/views/settings/components/keyboard-shortcuts-tab.tsx` | enter |
| `packages/views/settings/components/preferences-tab.tsx` | factory |
| `packages/views/settings/components/quick-chat-agent-row.tsx` | settings |
| `packages/views/settings/components/settings-layout.tsx` | settings |
| `packages/views/settings/components/settings-page.test.tsx` | workbench, external, window |
| `packages/views/settings/components/settings-page.tsx` | workbench, external, factory, settings, window |
| `packages/views/settings/components/use-settings-search-index.ts` | workbench, external, settings |
| `packages/views/settings/components/use-settings-tabs.ts` | workbench, external, settings |
| `packages/views/settings/components/workspace-tab.tsx` | settings |
| `packages/views/settings/index.ts` | workbench, external |
| `packages/views/test/issue-detail-harness.tsx` | window |
| `packages/views/workflows/column-handoff.tsx` | step-names |
| `packages/views/workflows/handoff-confirm-dialog.tsx` | step-names |
| `packages/views/workflows/handoff-form.tsx` | step-names |
| `packages/views/workflows/issue-flow-card.tsx` | step-names |
| `packages/views/workflows/project-workflow-sheet.tsx` | step-names |
| `packages/views/workflows/step-instructions-editor.tsx` | step-names |
| `packages/views/workflows/workflow-editor-page.test.tsx` | factory |
| `packages/views/workflows/workflow-editor-page.tsx` | factory |
| `packages/views/workflows/workflows-tab.tsx` | step-names |
| `pnpm-lock.yaml` | annotate, runfiles, workbench |
| `scripts/agent-cli-command-names.txt` | vibe |
| `scripts/run-frontend-quality.mjs` | window |
| `scripts/run-frontend-quality.test.mjs` | window |
| `server/cmd/migrate/main.go` | runfiles, panel, discussion, handoffs, automations |
| `server/cmd/migrate/migrate_platform_scan_fixes_test.go` | pulls |
| `server/cmd/multica/cmd_agent.go` | lights |
| `server/cmd/multica/cmd_agent_copy.go` | lights |
| `server/cmd/multica/cmd_autopilot.go` | automations |
| `server/cmd/multica/cmd_chat_wakeup.go` | pulls |
| `server/cmd/multica/cmd_environment.go` | envs |
| `server/cmd/multica/cmd_issue.go` | factory, dossier |
| `server/cmd/multica/cmd_issue_status.go` | factory |
| `server/cmd/multica/cmd_project.go` | factory, handoffs, canvas-live, step-words |
| `server/cmd/multica/cmd_project_test.go` | canvas-live |
| `server/cmd/multica/cmd_repo_gh_proxy_sync.go` | pulls, factory, person-steps |
| `server/cmd/multica/cmd_repo_gh_proxy_test.go` | person-steps |
| `server/cmd/multica/cmd_workflow.go` | factory, task-view, handoffs, person-steps, dossier, canvas-live, step-names, step-words |
| `server/cmd/multica/main.go` | panel |
| `server/cmd/server/listeners.go` | panel, automations |
| `server/cmd/server/listeners_scope_test.go` | panel |
| `server/cmd/server/main.go` | automations |
| `server/cmd/server/private_project_routes_test.go` | runfiles, panel, dossier |
| `server/cmd/server/router.go` | diffs-pr, runfiles, branch, panel, factory, discussion, plan, pipeline, handoffs, automations, run-model, dossier |
| `server/internal/daemon/agents_probe.go` | vibe |
| `server/internal/daemon/agents_refresh.go` | settings |
| `server/internal/daemon/client.go` | runfiles, fallback, branch, pickup, factory, automations, run-model, person-steps |
| `server/internal/daemon/client_test.go` | fallback, run-model |
| `server/internal/daemon/config.go` | vibe |
| `server/internal/daemon/daemon.go` | runfiles, fallback, branch, runtime-truth, vibe, pickup, factory |
| `server/internal/daemon/environments.go` | cases |
| `server/internal/daemon/execenv/context.go` | vibe |
| `server/internal/daemon/execenv/execenv.go` | fallback |
| `server/internal/daemon/execenv/runtime_config.go` | vibe, canvas |
| `server/internal/daemon/execenv/runtime_config_kind_test.go` | envs |
| `server/internal/daemon/execenv/runtime_config_sections.go` | envs, panel, choices |
| `server/internal/daemon/gc.go` | gc, runfiles |
| `server/internal/daemon/gc_git_state.go` | gc |
| `server/internal/daemon/gc_policy_test.go` | gc |
| `server/internal/daemon/gh_pr_sync.go` | pulls, factory |
| `server/internal/daemon/health.go` | runfiles |
| `server/internal/daemon/local_skills.go` | vibe |
| `server/internal/daemon/localenv/config.go` | cases |
| `server/internal/daemon/localenv/config_test.go` | cases |
| `server/internal/daemon/localenv/manager.go` | cases |
| `server/internal/daemon/prompt.go` | fallback, branch |
| `server/internal/daemon/rate_limits.go` | fallback, runtime-truth |
| `server/internal/daemon/rate_limits_test.go` | fallback |
| `server/internal/daemon/terminal_report_queue.go` | branch |
| `server/internal/daemon/types.go` | fallback, branch, run-model |
| `server/internal/daemon/wakeup.go` | runfiles, pickup, factory |
| `server/internal/daemon/wsrpc.go` | pickup |
| `server/internal/daemonws/hub.go` | runfiles, factory |
| `server/internal/daemonws/notifier.go` | runfiles |
| `server/internal/handler/agent.go` | branch, lights, run-model |
| `server/internal/handler/agent_names_test.go` | factory, lights |
| `server/internal/handler/autopilot.go` | automations |
| `server/internal/handler/autopilot_origin.go` | automations |
| `server/internal/handler/chat.go` | branch, factory, discussion |
| `server/internal/handler/chat_wakeup.go` | pulls |
| `server/internal/handler/comment.go` | task-chat |
| `server/internal/handler/comment_reply_actions.go` | factory |
| `server/internal/handler/config.go` | discussion, run-model |
| `server/internal/handler/daemon.go` | stalled, branch, pickup, discussion, automations, run-model, dossier |
| `server/internal/handler/github.go` | diffs-pr, factory, handoffs, automations, person-steps |
| `server/internal/handler/github_local_pr.go` | pulls, factory, handoffs, automations, person-steps |
| `server/internal/handler/github_test.go` | diffs-pr |
| `server/internal/handler/handler.go` | runfiles, factory, automations |
| `server/internal/handler/issue.go` | factory, pipeline, automations, person-steps, dossier, step-words |
| `server/internal/handler/issue_batch.go` | person-steps |
| `server/internal/handler/issue_blocker_plan_test.go` | factory |
| `server/internal/handler/issue_description_collab.go` | dossier |
| `server/internal/handler/issue_environment.go` | cases |
| `server/internal/handler/issue_environment_test.go` | cases |
| `server/internal/handler/issue_fields_projection_test.go` | factory, lights |
| `server/internal/handler/issue_payload_shape_test.go` | factory |
| `server/internal/handler/issue_status.go` | factory, person-steps |
| `server/internal/handler/issue_table_rows.go` | factory |
| `server/internal/handler/issue_wakeup_test.go` | factory |
| `server/internal/handler/issue_workflow.go` | factory, pipeline, task-view, handoffs, run-model, person-steps, dossier, step-names, step-words |
| `server/internal/handler/issue_workflow_entry.go` | factory, person-steps, dossier, step-names |
| `server/internal/handler/pr_auto_complete.go` | factory, handoffs, person-steps |
| `server/internal/handler/project.go` | pipeline, handoffs, person-steps |
| `server/internal/handler/project_member.go` | person-steps |
| `server/internal/handler/project_resource.go` | factory, canvas, handoffs, canvas-live |
| `server/internal/handler/runtime.go` | discussion |
| `server/internal/handler/runtime_rate_limit.go` | runtime-truth |
| `server/internal/handler/runtime_rate_limit_test.go` | runtime-truth |
| `server/internal/handler/storage_cleanup_unused_test.go` | automations |
| `server/internal/handler/task_transcript_purge.go` | runfiles |
| `server/internal/handler/wakeup_actor.go` | handoffs |
| `server/internal/handler/workspace.go` | factory, pulls, handoffs, automations |
| `server/internal/handler/workspace_delete_manifest_test.go` | runfiles, branch, panel, factory, handoffs, automations |
| `server/internal/handler/workspace_revoke.go` | panel, discussion |
| `server/internal/inbox/registry.go` | stalled, automations |
| `server/internal/inbox/snooze.go` | stalled |
| `server/internal/issuestatus/issuestatus.go` | step-names |
| `server/internal/issueworkflow/issueworkflow.go` | factory, step-names |
| `server/internal/issueworkflow/statusmap.go` | stalled, factory |
| `server/internal/issueworkflow/statusmap_test.go` | cases |
| `server/internal/issueworkflow/steprefs.go` | factory |
| `server/internal/metrics/labels.go` | vibe |
| `server/internal/middleware/guest.go` | panel, dossier |
| `server/internal/service/autopilot.go` | automations, run-model |
| `server/internal/service/autopilot_quota.go` | automations |
| `server/internal/service/builtin_skills/multica-platform/references/environments.md` | envs |
| `server/internal/service/builtin_skills/multica-platform/references/projects.md` | factory, handoffs, person-steps |
| `server/internal/service/chat_quick_actions.go` | choices |
| `server/internal/service/chat_session_delete.go` | branch |
| `server/internal/service/chat_wakeup.go` | pulls |
| `server/internal/service/chat_wakeup_condition.go` | pulls |
| `server/internal/service/issue.go` | factory, pipeline, dossier, handoffs |
| `server/internal/service/issue_wakeup.go` | stalled |
| `server/internal/service/qoder_issue_lifecycle.go` | person-steps |
| `server/internal/service/runtime_teardown.go` | branch, discussion |
| `server/internal/service/task.go` | choices, factory, discussion, run-model |
| `server/internal/util/pgx.go` | cases |
| `server/pkg/agent/agent.go` | branch, vibe, factory |
| `server/pkg/agent/antigravity.go` | runtime-truth |
| `server/pkg/agent/antigravity_catalog_unix_test.go` | runtime-truth |
| `server/pkg/agent/antigravity_env_test.go` | runtime-truth |
| `server/pkg/agent/antigravity_mcp_test.go` | runtime-truth |
| `server/pkg/agent/antigravity_test.go` | runtime-truth |
| `server/pkg/agent/claude.go` | branch, factory |
| `server/pkg/agent/claude_process.go` | branch, factory |
| `server/pkg/agent/codex.go` | branch, factory |
| `server/pkg/agent/devin.go` | runtime-truth |
| `server/pkg/agent/devin_test.go` | runtime-truth |
| `server/pkg/agent/grok_test.go` | runtime-truth |
| `server/pkg/agent/launch.go` | vibe |
| `server/pkg/agent/managed_mcp_support.go` | vibe |
| `server/pkg/agent/models.go` | runtime-truth, vibe |
| `server/pkg/agent/models_test.go` | runtime-truth |
| `server/pkg/agent/omp_test.go` | runtime-truth |
| `server/pkg/agent/rate_limit_probe.go` | runtime-truth, vibe |
| `server/pkg/agent/rate_limit_probe_unix_test.go` | runtime-truth |
| `server/pkg/agent/rate_limits.go` | runtime-truth |
| `server/pkg/agent/task_env_file.go` | fallback |
| `server/pkg/agent/thinking.go` | runtime-truth, vibe |
| `server/pkg/agent/thinking_test.go` | runtime-truth |
| `server/pkg/agent/warm_pool.go` | factory |
| `server/pkg/db/generated/account_deletion.sql.go` | discussion |
| `server/pkg/db/generated/agent.sql.go` | lights, discussion, run-model |
| `server/pkg/db/generated/autopilot.sql.go` | automations, run-model |
| `server/pkg/db/generated/chat.sql.go` | factory, discussion |
| `server/pkg/db/generated/comment_delivery_obligation.sql.go` | lights |
| `server/pkg/db/generated/github.sql.go` | pulls, factory, handoffs |
| `server/pkg/db/generated/github_snapshot.sql.go` | factory, handoffs |
| `server/pkg/db/generated/issue.sql.go` | factory, handoffs, automations |
| `server/pkg/db/generated/issue_blocker.sql.go` | factory |
| `server/pkg/db/generated/issue_description_collab.sql.go` | factory, dossier |
| `server/pkg/db/generated/issue_environment.sql.go` | cases |
| `server/pkg/db/generated/issue_property.sql.go` | factory |
| `server/pkg/db/generated/issue_workflow.sql.go` | factory, pipeline, handoffs, automations, person-steps |
| `server/pkg/db/generated/models.go` | runfiles, branch, panel, factory, lights, discussion, pipeline, handoffs, automations, run-model, dossier |
| `server/pkg/db/generated/pr_automation.sql.go` | factory |
| `server/pkg/db/generated/project.sql.go` | pipeline, handoffs, automations |
| `server/pkg/db/generated/project_member.sql.go` | pipeline, handoffs, automations |
| `server/pkg/db/generated/project_owner_recovery.sql.go` | pipeline, handoffs, automations |
| `server/pkg/db/generated/project_resource.sql.go` | factory, handoffs |
| `server/pkg/db/generated/qoder_issue_lifecycle.sql.go` | factory |
| `server/pkg/db/generated/runtime.sql.go` | lights, discussion |
| `server/pkg/db/generated/search_index.sql.go` | factory, pipeline, handoffs, automations |
| `server/pkg/db/generated/storage_cleanup.sql.go` | panel, handoffs, automations |
| `server/pkg/db/generated/supplement.sql.go` | task-chat |
| `server/pkg/db/generated/system_wakeup.sql.go` | factory |
| `server/pkg/db/generated/task_cleanup.sql.go` | discussion |
| `server/pkg/db/generated/wakeup.sql.go` | stalled, factory |
| `server/pkg/db/generated/workspace.sql.go` | branch, panel |
| `server/pkg/db/generated/workspace_delete.sql.go` | runfiles, branch, panel |
| `server/pkg/db/queries/agent.sql` | lights, discussion, run-model |
| `server/pkg/db/queries/autopilot.sql` | automations, run-model |
| `server/pkg/db/queries/chat.sql` | factory, discussion |
| `server/pkg/db/queries/github.sql` | pulls |
| `server/pkg/db/queries/issue.sql` | factory, handoffs, automations |
| `server/pkg/db/queries/issue_blocker.sql` | factory |
| `server/pkg/db/queries/issue_description_collab.sql` | dossier |
| `server/pkg/db/queries/issue_environment.sql` | cases |
| `server/pkg/db/queries/issue_workflow.sql` | factory, pipeline, person-steps |
| `server/pkg/db/queries/project.sql` | pipeline |
| `server/pkg/db/queries/runtime.sql` | discussion |
| `server/pkg/db/queries/storage_cleanup.sql` | panel, handoffs, automations |
| `server/pkg/db/queries/task_cleanup.sql` | discussion |
| `server/pkg/db/queries/wakeup.sql` | stalled |
| `server/pkg/db/queries/workspace.sql` | branch, panel |
| `server/pkg/db/queries/workspace_delete.sql` | runfiles, branch, panel |
| `server/pkg/protocol/events.go` | runfiles, panel, factory, handoffs |
| `server/pkg/protocol/messages.go` | runfiles, fallback, choices, factory, discussion, automations |
| `server/pkg/taskfailure/classify.go` | fallback |
| `server/pkg/taskfailure/content_filter_test.go` | fallback |
