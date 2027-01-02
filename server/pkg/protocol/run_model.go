package protocol

import "time"

// DaemonCapabilityRunModelV1 advertises that the daemon runs a task with the
// models its claim names (TaskAgentData.run_model) in place of the agent's own,
// and reports what ran. Without it the server keeps the agent's model and the
// run says so.
const DaemonCapabilityRunModelV1 = "run-model-v1"

// ModelRow is one tool, model and effort. An empty model or effort is the
// tool's own default.
type ModelRow struct {
	Provider      string `json:"provider"`
	Model         string `json:"model"`
	ThinkingLevel string `json:"thinking_level"`
}

// RunModel is the models of one run, resolved by the server: Rows in the order
// to try them, under the agent's own fallback conditions.
type RunModel struct {
	Rows []ModelRow `json:"rows"`
	// Notice is said in the run when its first row starts.
	Notice string `json:"notice,omitempty"`
}

// ModelSwitch is a row that could not finish the run, and why.
type ModelSwitch struct {
	Provider string `json:"provider"`
	Model    string `json:"model"`
	// Reason is a task failure reason.
	Reason string     `json:"reason"`
	Until  *time.Time `json:"until,omitempty"`
}

// ModelsExhausted says no row could finish the run.
type ModelsExhausted struct {
	// Until is when the first plan comes back, when a tool said so.
	Until *time.Time `json:"until,omitempty"`
	// NothingRan is a run no row could even start.
	NothingRan bool `json:"nothing_ran,omitempty"`
}

// RunModelReport is what a daemon tells about the models of a run. Every field
// is optional and replaces what was reported before.
type RunModelReport struct {
	Ran       *ModelRow        `json:"ran,omitempty"`
	Switches  []ModelSwitch    `json:"switches,omitempty"`
	Exhausted *ModelsExhausted `json:"exhausted,omitempty"`
}

// RunModelReply tells the daemon the server took the run back: it is no longer
// this claim's, and no result is to be reported for it.
type RunModelReply struct {
	Held bool `json:"held"`
}
