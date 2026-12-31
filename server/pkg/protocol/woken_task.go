package protocol

// A batch claim may name the tasks a targeted wakeup announced
// (ClaimWokenTaskIDsField). The server answers with why each one it did not
// hand out was left behind (ClaimUnclaimedWokenTasksField). Both are optional:
// an older server ignores the request field and never sends the answer.
const (
	ClaimWokenTaskIDsField        = "woken_task_ids"
	ClaimUnclaimedWokenTasksField = "woken_tasks_not_claimed"
)

// MaxWokenTaskIDs bounds the list in one claim.
const MaxWokenTaskIDs = 64

// Why a claim left a woken task behind. Any status other than queued is
// reported as UnclaimedStatusPrefix followed by the status. The other values
// come from the ExplainUnclaimedTasks query.
const (
	// Nothing blocks the task now: the claim lost a race for it.
	UnclaimedClaimable      = "claimable"
	UnclaimedRuntimeOffline = "runtime_offline"
	UnclaimedStatusPrefix   = "status_"
	// Claimed but not in the response: the server is putting it back.
	UnclaimedDispatched = UnclaimedStatusPrefix + "dispatched"
)

// UnclaimedWokenTask is one entry of the answer.
type UnclaimedWokenTask struct {
	TaskID string `json:"task_id"`
	Reason string `json:"reason"`
}
