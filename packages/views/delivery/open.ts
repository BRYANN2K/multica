/** One dialog for every door: the task's menu, its sheet, the chat's decision, a header. */

import { useModalStore } from "@multica/core/modals";

export const openPassTask = (issueId: string) => useModalStore.getState().open("issue-pass", { issueId });
export const openAskBack = (issueId: string) => useModalStore.getState().open("issue-ask-back", { issueId });
