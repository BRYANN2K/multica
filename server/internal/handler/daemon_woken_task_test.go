package handler

import (
	"context"
	"testing"

	"github.com/multica-ai/multica/server/internal/testutil"
	"github.com/multica-ai/multica/server/pkg/protocol"
)

type wokenClaimResponse struct {
	Tasks []struct {
		ID string `json:"id"`
	} `json:"tasks"`
	Unclaimed []protocol.UnclaimedWokenTask `json:"woken_tasks_not_claimed"`
}

// A batch claim that names woken tasks says why each one it did not hand out
// was left behind, and says nothing for runtimes outside the request.
func TestClaimTasksByRuntime_ReportsUnclaimedWokenTasks(t *testing.T) {
	if testHandler == nil || testPool == nil {
		t.Skip("database not available")
	}
	ctx := context.Background()
	rt := createClaimReclaimRuntime(t, ctx, "Woken rt")
	agent, issue := createClaimReclaimAgentAndIssue(t, ctx, rt, "Woken agent")
	_, otherIssue := createClaimReclaimAgentAndIssue(t, ctx, rt, "Woken other issue")
	dbfx.Exec(t, `UPDATE agent SET max_concurrent_tasks = 1 WHERE id = $1`, agent)
	active := createDispatchedClaimFixtureTask(t, ctx, agent, rt, issue, "1 second", true)
	// Running, so a second task for the same issue may be queued behind it.
	dbfx.Exec(t, `UPDATE agent_task_queue SET status = 'running' WHERE id = $1`, active)
	blocked := seedQueuedIssueTask(t, ctx, agent, rt, issue)
	capped := seedQueuedIssueTask(t, ctx, agent, rt, otherIssue)

	otherRT := createClaimReclaimRuntime(t, ctx, "Woken foreign rt")
	foreignAgent, foreignIssue := createClaimReclaimAgentAndIssue(t, ctx, otherRT, "Woken foreign agent")
	foreign := seedQueuedIssueTask(t, ctx, foreignAgent, otherRT, foreignIssue)

	req := newOwnerDaemonRequest("POST", "/api/daemon/tasks/claim", map[string]any{
		"daemon_id": batchClaimTestDaemonID, "runtime_ids": []string{rt}, "max_tasks": 5,
		protocol.ClaimWokenTaskIDsField: []string{blocked, capped, foreign, "not-a-uuid"},
	})
	resp := testutil.Decode[wokenClaimResponse](t, testHandler.ClaimTasksByRuntime, req, 200)

	got := map[string]string{}
	for _, task := range resp.Unclaimed {
		got[task.TaskID] = task.Reason
	}
	want := map[string]string{blocked: "conversation_busy", capped: "agent_at_capacity"}
	if len(resp.Tasks) != 0 || len(got) != len(want) || got[blocked] != want[blocked] || got[capped] != want[capped] {
		t.Fatalf("claimed %d, reasons %v; want none claimed and %v", len(resp.Tasks), got, want)
	}
}
