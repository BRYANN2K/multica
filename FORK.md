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
| `release` | Where the code is | One line for each branch a release goes through: its last arrival, what it waits for, and a card to promote it. Read only. |
| `decisions` | Decisions in the Plan | An open card with the label of the setting asks for a choice, says what it frees, and closes once answered. |
| `returns` | Rules drawn from returns | The results list what was refused and why. The third return with one cause proposes one line for a skill, which a person accepts, edits, refuses or takes out. |
| `guide` | Review guide | A review opens on what moved, what changes for the user, what the agent chose alone, and the files in the order to read them. |
| `tabs` | Tabs of a project | Open tabs belong to the project on screen. |
| `enter` | Enter sends in the chat | The chat has its own send key, Enter unless changed in the settings. Every other field keeps Send. |
| `look` | Calm look | Depth, softer greys and page titles that stand out, as an option of the Default theme. A ring around the picture of an agent says its state. |
| `ux` | Reading and errors | Headers and composers stay in view, page keys work without a click, a failed load is said, one word for one thing. |
| `window` | Full window | The frame, the side list, the Pilot page, the board and the task page as one window, with the night, the desktop or nothing behind it. One setting goes back to the classic layout. The full window opens on a home, the Chat page with nothing sent: the place of the first message then stands behind the whole window, the frame wearing its colors, and sending uncovers the app again. A setting opens on the last page instead. |
| `pickup` | Immediate pickup | A woken task that a claim leaves behind is asked for again within seconds, and both logs say why. |
| `panel` | Right panel views | A person, or the agent working for them, keeps views beside the work. They are stored per person, can be undone, and are written with `multica panel`. |
| `choices` | Choices as buttons | A question with choices ends with a `choices` block; the server keeps them as the quick actions of the answer. |
| `chat` | Chat in the window | Numbered choices, one live line per task named, search, `/watch`, quote or turn a selection into a task, and what changed since the last visit (`views/chat/components/extras`). |
| `runtime-truth` | Models, effort and quota as each CLI says them | Discovery and quota come from the protocol or the CLI, and an unknown quota says why. |
| `vibe` | Mistral Vibe runtime | A new provider is listed in every provider registry. |

## Shared files

| File | Features |
| --- | --- |
| `README.ja.md` | history |
| `README.md` | history |
| `README.pt-BR.md` | history |
| `README.zh.md` | history |
| `apps/desktop/.gitignore` | workbench |
| `apps/desktop/electron.vite.config.ts` | annotate, workbench |
| `apps/desktop/eslint.config.mjs` | workbench |
| `apps/desktop/package.json` | annotate, workbench |
| `apps/desktop/scripts/dev.mjs` | workbench |
| `apps/desktop/scripts/package-cli.test.mjs` | workbench |
| `apps/desktop/scripts/package.mjs` | workbench |
| `apps/desktop/src/main/main-app.ts` | annotate, runfiles, workbench, external, chat, pulls, window |
| `apps/desktop/src/main/renderer-web-preferences.ts` | annotate |
| `apps/desktop/src/main/window-foreground.test.ts` | workbench |
| `apps/desktop/src/main/window-foreground.ts` | workbench |
| `apps/desktop/src/preload/index.d.ts` | annotate, runfiles, workbench, window |
| `apps/desktop/src/preload/index.ts` | annotate, runfiles, workbench, window |
| `apps/desktop/src/renderer/src/App.tsx` | tabs, window |
| `apps/desktop/src/renderer/src/components/desktop-layout-v1.test.tsx` | diffs-pr, workbench, plan, window |
| `apps/desktop/src/renderer/src/components/desktop-layout.search-workspace.test.tsx` | diffs-pr, workbench, plan |
| `apps/desktop/src/renderer/src/components/desktop-layout.test.tsx` | diffs-pr, workbench, plan |
| `apps/desktop/src/renderer/src/components/desktop-layout.tsx` | diffs-pr, workbench, plan, window |
| `apps/desktop/src/renderer/src/components/desktop-layout.workspace-gate.test.tsx` | diffs-pr, workbench, plan |
| `apps/desktop/src/renderer/src/components/tab-bar.test.tsx` | tabs, ux |
| `apps/desktop/src/renderer/src/components/tab-bar.tsx` | workbench, tabs, ux, window |
| `apps/desktop/src/renderer/src/components/workspace-route-layout.test.tsx` | annotate, runfiles |
| `apps/desktop/src/renderer/src/globals.css` | look, model, window, first |
| `apps/desktop/src/renderer/src/hooks/use-tab-selection-shortcut.ts` | window |
| `apps/desktop/src/renderer/src/main.tsx` | workbench, external |
| `apps/desktop/src/renderer/src/pages/issue-detail-page.test.tsx` | ux |
| `apps/desktop/src/renderer/src/pages/issue-detail-page.tsx` | annotate, ux |
| `apps/desktop/src/renderer/src/platform/issue-view-tabs.tsx` | tabs |
| `apps/desktop/src/renderer/src/platform/navigation.test.tsx` | tabs |
| `apps/desktop/src/renderer/src/platform/navigation.tsx` | tabs, window |
| `apps/desktop/src/renderer/src/platform/workspace-window-bridge.tsx` | window |
| `apps/desktop/src/renderer/src/routes.tsx` | diffs-pr, annotate, workbench, external, chat, plan |
| `apps/desktop/src/renderer/src/stores/issue-tabs.ts` | tabs |
| `apps/desktop/src/renderer/src/stores/tab-store.test.ts` | ux |
| `apps/desktop/src/renderer/src/stores/tab-store.ts` | annotate, tabs, ux, window |
| `apps/desktop/tsconfig.node.json` | annotate |
| `apps/desktop/tsconfig.web.json` | annotate |
| `apps/desktop/vitest.config.ts` | annotate |
| `apps/docs/content/docs/*` | diffs-pr, annotate, envs, history, runfiles |
| `apps/mobile/components/chat/chat-message-list.tsx` | chat |
| `apps/mobile/components/inbox/detail-label.tsx` | stalled |
| `apps/mobile/locales/*/*.json` | stalled |
| `apps/web/app/[workspaceSlug]/(dashboard)/inbox/page.tsx` | plan |
| `apps/web/app/globals.css` | look, model, first |
| `packages/core/agents/index.ts` | fallback |
| `packages/core/agents/mcp-support.ts` | vibe |
| `packages/core/api/client.test.ts` | diffs-pr, runfiles |
| `packages/core/api/client.ts` | diffs-pr, annotate, runfiles, external, branch, pulls, window |
| `packages/core/api/schemas.ts` | diffs-pr, branch, pulls, runtime-truth |
| `packages/core/appearance/built-in-themes.ts` | look |
| `packages/core/appearance/index.test.ts` | look |
| `packages/core/appearance/index.ts` | look |
| `packages/core/chat/index.ts` | chat |
| `packages/core/chat/queries.ts` | pulls |
| `packages/core/diagnostics/diagnostic-context.test.ts` | external |
| `packages/core/drafts/reply-annotation.test.ts` | runfiles |
| `packages/core/drafts/reply-annotation.ts` | runfiles |
| `packages/core/github/queries.ts` | diffs-pr |
| `packages/core/inbox/filters.ts` | stalled |
| `packages/core/issues/stores/comment-draft-store.ts` | runfiles |
| `packages/core/package.json` | runfiles, external, chat, plan, tabs, branch, pulls, window, first |
| `packages/core/paths/paths.ts` | external, chat |
| `packages/core/paths/route-icons.ts` | annotate, workbench, external, plan |
| `packages/core/paths/spaces.test.ts` | annotate |
| `packages/core/paths/tab-presentation.test.ts` | workbench, plan |
| `packages/core/paths/tab-presentation.ts` | diffs-pr, workbench, external, chat, plan |
| `packages/core/paths/tab-subject.test.ts` | chat, plan |
| `packages/core/paths/tab-subject.ts` | diffs-pr, workbench, external, chat, plan |
| `packages/core/realtime/use-realtime-sync-task-messages.test.tsx` | runfiles |
| `packages/core/realtime/use-realtime-sync.ts` | runfiles, pulls, window |
| `packages/core/runtimes/display.ts` | vibe |
| `packages/core/runtimes/rate-limits.ts` | runtime-truth, vibe |
| `packages/core/shortcuts/definitions.ts` | enter |
| `packages/core/shortcuts/index.ts` | enter |
| `packages/core/shortcuts/store.test.ts` | enter |
| `packages/core/shortcuts/store.ts` | enter |
| `packages/core/types/agent.ts` | runtime-truth, vibe |
| `packages/core/types/chat.ts` | branch, chat |
| `packages/core/types/events.ts` | window |
| `packages/core/types/github.ts` | diffs-pr |
| `packages/core/types/inbox.ts` | stalled |
| `packages/core/types/index.ts` | diffs-pr, branch |
| `packages/ui/components/common/reaction-bar.tsx` | ux |
| `packages/ui/docs/motion.md` | look, pulls, model |
| `packages/ui/docs/motion.zh.md` | look, pulls, model |
| `packages/ui/icons/drawings/drawings.mjs` | runfiles, workbench, external |
| `packages/ui/icons/glyphs.ts` | runfiles, workbench, external |
| `packages/ui/icons/index.ts` | runfiles |
| `packages/ui/package.json` | look, model, window, first |
| `packages/views/agents/components/agent-advanced-settings.test.tsx` | fallback |
| `packages/views/agents/components/agent-advanced-settings.tsx` | fallback |
| `packages/views/agents/components/inspector/model-capability.test.ts` | runtime-truth |
| `packages/views/agents/components/inspector/model-capability.ts` | runtime-truth |
| `packages/views/agents/components/inspector/model-change-cleanup.test.ts` | runtime-truth |
| `packages/views/agents/components/inspector/model-change-cleanup.ts` | runtime-truth |
| `packages/views/agents/components/inspector/model-picker.tsx` | fallback |
| `packages/views/agents/components/inspector/thinking-picker.test.tsx` | runtime-truth |
| `packages/views/agents/components/inspector/thinking-picker.tsx` | runtime-truth |
| `packages/views/agents/components/inspector/thinking-prop-row.test.tsx` | runtime-truth |
| `packages/views/agents/components/inspector/thinking-prop-row.tsx` | chat, runtime-truth |
| `packages/views/agents/components/tabs/activity-tab.tsx` | runfiles |
| `packages/views/agents/components/tabs/runtime-config-tab.tsx` | fallback |
| `packages/views/autopilots/components/autopilot-detail-page.test.tsx` | ux |
| `packages/views/autopilots/components/autopilot-detail-page.tsx` | ux |
| `packages/views/chat/chat-page.test.tsx` | chat, first |
| `packages/views/chat/chat-page.tsx` | chat, branch, first |
| `packages/views/chat/components/chat-automation-button.test.tsx` | chat |
| `packages/views/chat/components/chat-automation-button.tsx` | chat |
| `packages/views/chat/components/chat-column.ts` | chat |
| `packages/views/chat/components/chat-conversation-body.test.tsx` | ux |
| `packages/views/chat/components/chat-conversation-body.tsx` | chat, ux, pulls, first |
| `packages/views/chat/components/chat-input-upload-unmount.test.tsx` | chat |
| `packages/views/chat/components/chat-input.test.tsx` | enter |
| `packages/views/chat/components/chat-input.tsx` | chat, enter, first, model |
| `packages/views/chat/components/chat-message-list.test.tsx` | calls, chat |
| `packages/views/chat/components/chat-message-list.tsx` | chat, ux, branch, pulls, first |
| `packages/views/chat/components/chat-session-header.tsx` | chat |
| `packages/views/chat/components/chat-thinking-stream.test.tsx` | calls |
| `packages/views/chat/components/chat-thinking-stream.tsx` | calls, chat, first |
| `packages/views/chat/components/chat-thread-list.tsx` | chat |
| `packages/views/chat/components/chat-turn-minimap.tsx` | ux |
| `packages/views/chat/components/chat-virtual-list.tsx` | chat |
| `packages/views/chat/components/chat-wakeups.test.tsx` | chat |
| `packages/views/chat/components/chat-wakeups.tsx` | chat |
| `packages/views/chat/components/chat-window-messages.tsx` | ux |
| `packages/views/chat/components/chat-window.tsx` | branch |
| `packages/views/chat/components/use-chat-annotations.ts` | chat |
| `packages/views/chat/components/use-chat-controller.test.tsx` | chat |
| `packages/views/chat/components/use-chat-controller.ts` | chat |
| `packages/views/chat/components/use-chat-conversation.ts` | ux |
| `packages/views/chat/lib/thinking-steps.test.ts` | calls |
| `packages/views/chat/lib/thinking-steps.ts` | calls |
| `packages/views/common/actor-avatar.tsx` | look |
| `packages/views/common/task-transcript/agent-transcript-dialog.test.tsx` | calls, runfiles |
| `packages/views/common/task-transcript/agent-transcript-dialog.tsx` | calls, runfiles |
| `packages/views/common/task-transcript/build-steps.test.ts` | calls |
| `packages/views/common/task-transcript/build-steps.ts` | calls |
| `packages/views/common/task-transcript/build-timeline.test.ts` | calls |
| `packages/views/common/task-transcript/build-timeline.ts` | calls |
| `packages/views/common/task-transcript/run-outcome.test.ts` | runfiles |
| `packages/views/common/task-transcript/run-outcome.ts` | runfiles |
| `packages/views/common/task-transcript/tool-details-hidden.tsx` | calls |
| `packages/views/docs/components/doc-history-page.test.tsx` | ux |
| `packages/views/docs/components/doc-history-page.tsx` | ux |
| `packages/views/docs/components/doc-not-found.test.tsx` | ux |
| `packages/views/docs/components/doc-page.tsx` | ux |
| `packages/views/editor/attachment.tsx` | chat |
| `packages/views/editor/content-editor.tsx` | chat, enter |
| `packages/views/editor/dynamic-block.tsx` | chat |
| `packages/views/editor/extensions/file-upload.ts` | chat |
| `packages/views/editor/extensions/index.ts` | chat, enter |
| `packages/views/editor/extensions/slash-command-suggestion.tsx` | chat |
| `packages/views/editor/extensions/submit-shortcut.test.ts` | enter |
| `packages/views/editor/extensions/submit-shortcut.ts` | enter |
| `packages/views/editor/html-block-preview.tsx` | chat |
| `packages/views/editor/index.ts` | workbench |
| `packages/views/editor/mermaid-diagram.tsx` | window |
| `packages/views/editor/styles/shell.css` | chat |
| `packages/views/editor/utils/html-block-document.test.ts` | chat |
| `packages/views/editor/utils/html-block-document.ts` | chat |
| `packages/views/extensions/index.ts` | workbench, external |
| `packages/views/i18n/resources-types.ts` | workbench, plan, window, first |
| `packages/views/inbox/components/inbox-detail-label.tsx` | stalled |
| `packages/views/inbox/components/inbox-page-query.test.tsx` | plan |
| `packages/views/inbox/components/inbox-page.test.tsx` | plan |
| `packages/views/inbox/components/inbox-page.tsx` | annotate, plan |
| `packages/views/inbox/components/inbox-view.ts` | plan |
| `packages/views/inbox/components/v1-inbox-sections.ts` | stalled |
| `packages/views/issue-views/view-header.tsx` | window |
| `packages/views/issues/actions/issue-actions-dropdown.tsx` | annotate |
| `packages/views/issues/actions/issue-actions-menu-items.tsx` | annotate |
| `packages/views/issues/components/annotation-composer.tsx` | runfiles |
| `packages/views/issues/components/board-card.tsx` | window |
| `packages/views/issues/components/board-column.tsx` | ux, window |
| `packages/views/issues/components/board-view-project-grouping.test.tsx` | ux |
| `packages/views/issues/components/board-view.tsx` | ux, window |
| `packages/views/issues/components/comment-composers.test.tsx` | annotate, runfiles |
| `packages/views/issues/components/comment-input.tsx` | annotate, runfiles, window |
| `packages/views/issues/components/composer-focus.ts` | runfiles |
| `packages/views/issues/components/find-bar.tsx` | chat |
| `packages/views/issues/components/index.ts` | external |
| `packages/views/issues/components/inline-comment-run.test.tsx` | calls |
| `packages/views/issues/components/inline-comment-run.tsx` | calls |
| `packages/views/issues/components/issue-detail-route.tsx` | annotate |
| `packages/views/issues/components/issue-detail.subscriptions.test.tsx` | runfiles |
| `packages/views/issues/components/issue-detail.test.tsx` | history |
| `packages/views/issues/components/issue-detail.tsx` | annotate, history, external, ux, window |
| `packages/views/issues/components/issue-environments-section.test.tsx` | workbench |
| `packages/views/issues/components/issue-environments-section.tsx` | workbench |
| `packages/views/issues/components/issues-page.test.tsx` | window |
| `packages/views/issues/components/pull-request-list.test.tsx` | diffs-pr, workbench, external |
| `packages/views/issues/components/pull-request-list.tsx` | diffs-pr, ux |
| `packages/views/issues/components/pull-requests-section.tsx` | diffs-pr |
| `packages/views/issues/components/reply-annotations.tsx` | runfiles |
| `packages/views/issues/components/reply-input.tsx` | runfiles |
| `packages/views/issues/components/task-run-labels.test.ts` | runfiles |
| `packages/views/issues/components/task-run-labels.ts` | runfiles |
| `packages/views/issues/components/thread-minimap.test.tsx` | runfiles |
| `packages/views/issues/components/thread-minimap.tsx` | runfiles |
| `packages/views/issues/components/use-comment-annotations.tsx` | chat |
| `packages/views/issues/hooks/use-in-page-find.ts` | window |
| `packages/views/issues/surface/issue-surface.test.tsx` | window |
| `packages/views/issues/surface/issue-surface.tsx` | window |
| `packages/views/issues/utils/scroll-to-timeline-comment.ts` | window |
| `packages/views/layout/breadcrumb-header.tsx` | chat, ux |
| `packages/views/layout/global-actions.test.tsx` | tabs |
| `packages/views/layout/global-actions.tsx` | tabs |
| `packages/views/layout/global-shortcuts.tsx` | tabs, ux |
| `packages/views/layout/index.ts` | annotate, window |
| `packages/views/layout/panels/inbox-section.test.tsx` | plan |
| `packages/views/layout/rail-workspaces.tsx` | window |
| `packages/views/layout/route-icon-components.tsx` | annotate, workbench, external, plan |
| `packages/views/layout/sidebar-project-menu.tsx` | window |
| `packages/views/layout/tab-presentation.test.tsx` | plan, ux |
| `packages/views/layout/tab-presentation.tsx` | diffs-pr, workbench, ux |
| `packages/views/layout/v1-settings-sidebar.tsx` | ux |
| `packages/views/layout/v1-sidebar.test.tsx` | plan |
| `packages/views/layout/v1-sidebar.tsx` | external, plan, tabs, window |
| `packages/views/locales/*/*.json` | diffs-pr, annotate, calls, history, runfiles, stalled, fallback, chat, plan, tabs, ux, runtime-truth |
| `packages/views/locales/en.ts` | workbench, plan, window, first |
| `packages/views/locales/en/settings.json` | enter |
| `packages/views/locales/es.ts` | workbench, plan, window, first |
| `packages/views/locales/es/settings.json` | enter |
| `packages/views/locales/fr.ts` | workbench, plan, window, first |
| `packages/views/locales/fr/settings.json` | enter |
| `packages/views/locales/ja.ts` | workbench, plan, window, first |
| `packages/views/locales/ja/settings.json` | enter |
| `packages/views/locales/ko.ts` | workbench, plan, window, first |
| `packages/views/locales/ko/settings.json` | enter |
| `packages/views/locales/pt-BR.ts` | workbench, plan, window, first |
| `packages/views/locales/pt-BR/settings.json` | enter |
| `packages/views/locales/ru.ts` | workbench, plan, window, first |
| `packages/views/locales/ru/settings.json` | enter |
| `packages/views/locales/zh-Hans.ts` | workbench, plan, window, first |
| `packages/views/locales/zh-Hans/settings.json` | enter |
| `packages/views/locales/zh-Hant.ts` | workbench, plan, window, first |
| `packages/views/locales/zh-Hant/settings.json` | enter |
| `packages/views/modals/keyboard-shortcuts.test.tsx` | ux |
| `packages/views/modals/keyboard-shortcuts.tsx` | ux, enter |
| `packages/views/navigation/types.ts` | tabs |
| `packages/views/package.json` | runfiles, workbench, external, chat, plan, pulls, window |
| `packages/views/platform/index.ts` | diffs-pr, annotate, runfiles, workbench, external |
| `packages/views/projects/components/index.ts` | tabs |
| `packages/views/projects/components/project-detail.test.tsx` | ux |
| `packages/views/projects/components/project-detail.tsx` | ux |
| `packages/views/projects/components/project-workbench-chat-r3.test.tsx` | chat |
| `packages/views/projects/components/project-workbench-peek-anchor.test.tsx` | window |
| `packages/views/projects/components/project-workbench.tsx` | plan, window |
| `packages/views/projects/components/workbench-storage.ts` | plan |
| `packages/views/runtimes/components/provider-logo.tsx` | vibe |
| `packages/views/runtimes/components/rate-limit-section.tsx` | runtime-truth |
| `packages/views/runtimes/components/runtime-machines.ts` | fallback |
| `packages/views/runtimes/components/runtime-profile-catalog.ts` | vibe |
| `packages/views/runtimes/index.ts` | window |
| `packages/views/search/commands/global-commands.tsx` | tabs |
| `packages/views/search/footer.tsx` | ux |
| `packages/views/search/root-view.tsx` | external |
| `packages/views/search/use-root-model.ts` | external |
| `packages/views/settings/components/appearance-tab.test.tsx` | runfiles, look |
| `packages/views/settings/components/appearance-tab.tsx` | runfiles, window, first |
| `packages/views/settings/components/keyboard-shortcuts-tab.test.tsx` | plan |
| `packages/views/settings/components/keyboard-shortcuts-tab.tsx` | enter |
| `packages/views/settings/components/settings-page.test.tsx` | workbench, external |
| `packages/views/settings/components/settings-page.tsx` | workbench, external |
| `packages/views/settings/components/use-settings-search-index.ts` | workbench, external |
| `packages/views/settings/components/use-settings-tabs.ts` | workbench, external |
| `packages/views/settings/index.ts` | workbench, external |
| `packages/views/test/issue-detail-harness.tsx` | window |
| `pnpm-lock.yaml` | annotate, runfiles, workbench |
| `scripts/agent-cli-command-names.txt` | vibe |
| `server/cmd/migrate/main.go` | runfiles, panel |
| `server/cmd/multica/cmd_environment.go` | envs |
| `server/cmd/multica/main.go` | panel |
| `server/cmd/server/listeners.go` | panel |
| `server/cmd/server/listeners_scope_test.go` | panel |
| `server/cmd/server/private_project_routes_test.go` | runfiles, panel |
| `server/cmd/server/router.go` | diffs-pr, runfiles, branch, panel |
| `server/internal/daemon/agents_probe.go` | vibe |
| `server/internal/daemon/client.go` | runfiles, fallback, branch, pickup |
| `server/internal/daemon/client_test.go` | fallback |
| `server/internal/daemon/config.go` | vibe |
| `server/internal/daemon/daemon.go` | runfiles, fallback, branch, runtime-truth, vibe, pickup |
| `server/internal/daemon/execenv/context.go` | vibe |
| `server/internal/daemon/execenv/execenv.go` | fallback |
| `server/internal/daemon/execenv/runtime_config.go` | vibe |
| `server/internal/daemon/execenv/runtime_config_kind_test.go` | envs |
| `server/internal/daemon/execenv/runtime_config_sections.go` | envs, panel, choices |
| `server/internal/daemon/gc.go` | gc, runfiles |
| `server/internal/daemon/gc_git_state.go` | gc |
| `server/internal/daemon/gc_policy_test.go` | gc |
| `server/internal/daemon/health.go` | runfiles |
| `server/internal/daemon/local_skills.go` | vibe |
| `server/internal/daemon/prompt.go` | fallback, branch |
| `server/internal/daemon/rate_limits.go` | fallback, runtime-truth |
| `server/internal/daemon/rate_limits_test.go` | fallback |
| `server/internal/daemon/terminal_report_queue.go` | branch |
| `server/internal/daemon/types.go` | fallback, branch |
| `server/internal/daemon/wakeup.go` | runfiles, pickup |
| `server/internal/daemon/wsrpc.go` | pickup |
| `server/internal/daemonws/hub.go` | runfiles |
| `server/internal/daemonws/notifier.go` | runfiles |
| `server/internal/handler/agent.go` | branch |
| `server/internal/handler/chat.go` | branch |
| `server/internal/handler/daemon.go` | stalled, branch, pickup |
| `server/internal/handler/github.go` | diffs-pr |
| `server/internal/handler/github_test.go` | diffs-pr |
| `server/internal/handler/handler.go` | runfiles |
| `server/internal/handler/runtime_rate_limit.go` | runtime-truth |
| `server/internal/handler/runtime_rate_limit_test.go` | runtime-truth |
| `server/internal/handler/task_transcript_purge.go` | runfiles |
| `server/internal/handler/workspace_delete_manifest_test.go` | runfiles, branch, panel |
| `server/internal/handler/workspace_revoke.go` | panel |
| `server/internal/inbox/registry.go` | stalled |
| `server/internal/inbox/snooze.go` | stalled |
| `server/internal/issueworkflow/statusmap.go` | stalled |
| `server/internal/metrics/labels.go` | vibe |
| `server/internal/middleware/guest.go` | panel |
| `server/internal/service/builtin_skills/multica-platform/references/environments.md` | envs |
| `server/internal/service/chat_quick_actions.go` | choices |
| `server/internal/service/chat_session_delete.go` | branch |
| `server/internal/service/issue_wakeup.go` | stalled |
| `server/internal/service/runtime_teardown.go` | branch |
| `server/internal/service/task.go` | choices |
| `server/pkg/agent/agent.go` | branch, vibe |
| `server/pkg/agent/antigravity.go` | runtime-truth |
| `server/pkg/agent/antigravity_catalog_unix_test.go` | runtime-truth |
| `server/pkg/agent/antigravity_env_test.go` | runtime-truth |
| `server/pkg/agent/antigravity_mcp_test.go` | runtime-truth |
| `server/pkg/agent/antigravity_test.go` | runtime-truth |
| `server/pkg/agent/claude.go` | branch |
| `server/pkg/agent/claude_process.go` | branch |
| `server/pkg/agent/codex.go` | branch |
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
| `server/pkg/db/generated/models.go` | runfiles, branch, panel |
| `server/pkg/db/generated/storage_cleanup.sql.go` | panel |
| `server/pkg/db/generated/wakeup.sql.go` | stalled |
| `server/pkg/db/generated/workspace.sql.go` | branch, panel |
| `server/pkg/db/generated/workspace_delete.sql.go` | runfiles, branch, panel |
| `server/pkg/db/queries/storage_cleanup.sql` | panel |
| `server/pkg/db/queries/wakeup.sql` | stalled |
| `server/pkg/db/queries/workspace.sql` | branch, panel |
| `server/pkg/db/queries/workspace_delete.sql` | runfiles, branch, panel |
| `server/pkg/protocol/events.go` | runfiles, panel |
| `server/pkg/protocol/messages.go` | runfiles, fallback, choices |
| `server/pkg/taskfailure/classify.go` | fallback |
| `server/pkg/taskfailure/content_filter_test.go` | fallback |
