/** One dialog for every door: the task's menu, its sheet, the chat's decision, a header, a map. */

import { useModalStore } from "@multica/core/modals";

export const openPassTask = (issueId: string) => useModalStore.getState().open("issue-pass", { issueId });
export const openAskBack = (issueId: string) => useModalStore.getState().open("issue-ask-back", { issueId });
export const openPrepareVersion = (projectId: string) => useModalStore.getState().open("project-prepare-version", { projectId });
/** The roads of a project's repositories, and the studio that holds its versions. */
export const openRoads = (projectId: string) => useModalStore.getState().open("project-roads", { projectId });
