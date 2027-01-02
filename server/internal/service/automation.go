package service

// Automations that open tasks from what their runs find: the choices of one,
// the road a task born from it takes, and what is written on that task. Names of
// studios, lanes, steps and holders all come from the workflows of the
// workspace; nothing here knows any of them.

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/multica-ai/multica/server/internal/issueposition"
	"github.com/multica-ai/multica/server/internal/issuestatus"
	"github.com/multica-ai/multica/server/internal/issueworkflow"
	"github.com/multica-ai/multica/server/internal/util"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
	"github.com/multica-ai/multica/server/pkg/dbid"
)

// ExecutionModeFindings opens tasks only from the findings of a run.
const ExecutionModeFindings = "findings"

// AutopilotSourceEvent marks a run something in the app started.
const AutopilotSourceEvent = "event"

// AutopilotPauseDraft is an automation an agent prepared that nobody accepted.
const AutopilotPauseDraft = "draft"

// Defaults of the choices an automation has not made.
const (
	DefaultFindingCap       = 3
	MaxFindingCap           = 50
	DefaultUrgentSeverity   = "high"
	MaxFindingsPerRun       = 200
	MaxFindingKeyRunes      = 200
	MaxFindingTitleRunes    = 256
	MaxFindingBodyRunes     = 50000
	MaxFindingSourceRunes   = 500
	MaxUncheckedReasonRunes = 2000
)

// FindingSeverities is the ordered set, worst first.
var FindingSeverities = []string{"critical", "high", "medium", "low"}

// SeverityRank is 0 for the worst; an unknown severity ranks after every one.
func SeverityRank(severity string) int {
	if i := slices.Index(FindingSeverities, severity); i >= 0 {
		return i
	}
	return len(FindingSeverities)
}

// SeverityPriority is the priority of a task born with the severity.
func SeverityPriority(severity string) string {
	if severity == "critical" {
		return "urgent"
	}
	return severity
}

// FindingPolicy is what an automation does with what it finds.
type FindingPolicy struct {
	// Cap is the most tasks one run opens; the rest is summed up on the run.
	Cap int `json:"cap"`
	// UpdateOpen completes the task already open for a key instead of opening
	// another one.
	UpdateOpen bool `json:"update_open"`
	// UrgentFrom is the least severity that counts as serious.
	UrgentFrom string `json:"urgent_from"`
	// NotifyUserIDs are the members who asked to hear of a serious one at once.
	NotifyUserIDs []string `json:"notify_user_ids"`
	// StudioWorkflowID and LaneKey say where a task is born; empty for the
	// project's workflow and its default lane.
	StudioWorkflowID string `json:"studio_workflow_id"`
	LaneKey          string `json:"lane_key"`
}

// ParseFindingPolicy reads a stored policy; what it leaves out takes a default.
func ParseFindingPolicy(raw []byte) FindingPolicy {
	p := FindingPolicy{UpdateOpen: true}
	if len(raw) > 0 {
		_ = json.Unmarshal(raw, &p)
	}
	if p.Cap < 1 || p.Cap > MaxFindingCap {
		p.Cap = DefaultFindingCap
	}
	if SeverityRank(p.UrgentFrom) == len(FindingSeverities) {
		p.UrgentFrom = DefaultUrgentSeverity
	}
	if p.NotifyUserIDs == nil {
		p.NotifyUserIDs = []string{}
	}
	return p
}

// Serious reports whether the severity is worth telling at once.
func (p FindingPolicy) Serious(severity string) bool {
	return SeverityRank(severity) <= SeverityRank(p.UrgentFrom)
}

// The events of the app that can start an automation.
const (
	AppEventStepReached   = "step_reached"
	AppEventReleaseMerged = "release_merged"
)

// AppEvent is what an 'event' trigger waits for.
type AppEvent struct {
	Type string `json:"type"`
	// StatusKey is the step a task reaches; WorkflowID narrows it to the tasks
	// that follow one workflow, such as a studio.
	StatusKey  string `json:"status_key,omitempty"`
	WorkflowID string `json:"workflow_id,omitempty"`
}

// ParseAppEvent reads a stored event; a malformed one waits for nothing.
func ParseAppEvent(raw []byte) AppEvent {
	var e AppEvent
	_ = json.Unmarshal(raw, &e)
	return e
}

// RoadStep is one step a task born from an automation goes through.
type RoadStep struct {
	StatusKey string
	// HolderType and HolderID are who has the task on the step, empty for
	// nobody.
	HolderType string
	HolderID   pgtype.UUID
	// Person: someone must act there.
	Person bool
}

// WorkflowMergesCode reports whether the workflow says anything about the pull
// requests of its tasks: where a merged one goes, a wait for its checks, or a
// step that shows its changes.
func WorkflowMergesCode(def issueworkflow.Definition) bool {
	if def.AfterMerge != (issueworkflow.AfterMerge{}) {
		return true
	}
	return slices.ContainsFunc(def.Steps, func(s issueworkflow.Step) bool {
		return s.Gate == issueworkflow.GateChecks || s.View == "changes" || s.View == "review" || s.View == "release"
	})
}

// AutomationPlace is where a task of an automation is born and what it goes
// through from there.
type AutomationPlace struct {
	// Project is zero when the automation has none.
	Project db.Project
	// Definition is the workflow the task follows; nil when none applies.
	Definition *issueworkflow.Definition
	// StudioID is the workflow set on the task itself, invalid for the
	// project's.
	StudioID pgtype.UUID
	LaneKey  string
	Road     []RoadStep
	// MergesCode: see WorkflowMergesCode.
	MergesCode bool
	// Problem is why a task cannot take this road, empty when it can.
	Problem string
}

// Chosen reports whether the automation says where its tasks are born.
func (p AutomationPlace) Chosen() bool { return p.StudioID.Valid || p.LaneKey != "" }

// HasPerson reports whether a person holds a step of the road.
func (p AutomationPlace) HasPerson() bool {
	return slices.ContainsFunc(p.Road, func(s RoadStep) bool { return s.Person })
}

// The problems of a place. The clients word them.
const (
	PlaceProjectGone     = "project_gone"
	PlaceProjectArchived = "project_archived"
	PlaceStudioGone      = "studio_gone"
	PlaceLaneGone        = "lane_gone"
	PlaceNoPerson        = "no_person"
)

// PlaceProblemText words a problem where English is written on a task.
func PlaceProblemText(problem string) string {
	switch problem {
	case PlaceProjectGone:
		return "the project of the automation no longer exists"
	case PlaceProjectArchived:
		return "the project of the automation is archived"
	case PlaceStudioGone:
		return "the studio the automation names is no longer part of the project's pipeline"
	case PlaceLaneGone:
		return "the lane the automation names no longer exists"
	case PlaceNoPerson:
		return "no step of this lane is held by a person, in a workflow that merges code, and the project does not allow it"
	}
	return problem
}

// AutomationPlaceInput names the choice to resolve.
type AutomationPlaceInput struct {
	WorkspaceID pgtype.UUID
	ProjectID   pgtype.UUID
	// StudioWorkflowID and LaneKey are the choice, either may be empty.
	StudioWorkflowID string
	LaneKey          string
	// AssigneeType and AssigneeID hold the task until a step hands it on.
	AssigneeType string
	AssigneeID   pgtype.UUID
}

// Studio is a workflow of a project's pipeline.
type Studio struct {
	StatusKey  string
	WorkflowID string
}

// ProjectStudios lists the studios of the project's pipeline, in step order.
func ProjectStudios(ctx context.Context, q *db.Queries, project db.Project) ([]Studio, error) {
	if !project.ID.Valid || !project.PipelineWorkflowID.Valid {
		return nil, nil
	}
	rows, err := q.ListIssueWorkflows(ctx, project.WorkspaceID)
	if err != nil {
		return nil, err
	}
	known := map[string]db.IssueWorkflow{}
	for _, row := range rows {
		known[util.UUIDToString(row.ID)] = row
	}
	pipeline, ok := known[util.UUIDToString(project.PipelineWorkflowID)]
	if !ok {
		return nil, nil
	}
	def, err := issueworkflow.Decode(pipeline)
	if err != nil {
		return nil, err
	}
	out := []Studio{}
	for _, step := range def.Steps {
		if _, ok := known[step.ChildWorkflowID]; ok {
			out = append(out, Studio{StatusKey: step.StatusKey, WorkflowID: step.ChildWorkflowID})
		}
	}
	return out, nil
}

// ResolveAutomationPlace reads the choice against the workflows as they are
// now. It is asked when a choice is saved and again when it is used.
func ResolveAutomationPlace(ctx context.Context, q *db.Queries, in AutomationPlaceInput) (AutomationPlace, error) {
	var out AutomationPlace
	if in.ProjectID.Valid {
		project, err := q.GetProjectInWorkspace(ctx, db.GetProjectInWorkspaceParams{ID: in.ProjectID, WorkspaceID: in.WorkspaceID})
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			out.Problem = PlaceProjectGone
			return out, nil
		case err != nil:
			return out, err
		}
		out.Project = project
		if project.ArchivedAt.Valid {
			out.Problem = PlaceProjectArchived
		}
	}

	if in.StudioWorkflowID != "" {
		studios, err := ProjectStudios(ctx, q, out.Project)
		if err != nil {
			return out, err
		}
		i := slices.IndexFunc(studios, func(s Studio) bool { return s.WorkflowID == in.StudioWorkflowID })
		if i < 0 {
			out.Problem = PlaceStudioGone
			return out, nil
		}
		id, err := util.ParseUUID(in.StudioWorkflowID)
		if err != nil {
			return out, err
		}
		row, err := q.GetIssueWorkflow(ctx, db.GetIssueWorkflowParams{ID: id, WorkspaceID: in.WorkspaceID})
		if err != nil {
			return out, err
		}
		def, err := issueworkflow.Decode(row)
		if err != nil {
			return out, err
		}
		out.StudioID, out.Definition = id, &def
	} else {
		def, _, err := issueworkflow.ForProject(ctx, q, in.WorkspaceID, out.Project.ID)
		if err != nil {
			return out, err
		}
		if def == nil {
			if def, err = issueworkflow.OutsideProject(ctx, q, in.WorkspaceID); err != nil {
				return out, err
			}
		}
		out.Definition = def
	}

	def := out.Definition
	if def == nil {
		if in.LaneKey != "" {
			out.Problem = PlaceLaneGone
		}
		return out, nil
	}
	if in.LaneKey != "" {
		if !slices.ContainsFunc(def.Lanes, func(l issueworkflow.Lane) bool { return l.Key == in.LaneKey }) {
			out.Problem = PlaceLaneGone
			return out, nil
		}
		out.LaneKey = in.LaneKey
	}

	resolver := issuestatus.NewResolver(in.WorkspaceID)
	view := def.ForLane(out.LaneKey, issueworkflow.StartStatus)
	holderType, holderID := in.AssigneeType, in.AssigneeID
	for _, step := range view.Steps {
		switch step.StatusKey {
		case issuestatus.Backlog, issuestatus.Blocked:
			continue
		}
		switch resolver.Effective(ctx, q, step.StatusKey) {
		case issuestatus.Done, issuestatus.Cancelled:
			continue
		}
		// Without a choice the task is born as it always was: the step it
		// starts on hands it to nobody else. Outside a project no step does.
		born := step.StatusKey == issueworkflow.StartStatus && !out.Chosen()
		if out.Project.ID.Valid && step.HandsOff() && !born {
			if t, id, ok := issueworkflow.ResolveHandler(step, out.Project, "agent", in.AssigneeID); ok {
				holderType, holderID = t, id
			}
		}
		out.Road = append(out.Road, RoadStep{
			StatusKey: step.StatusKey, HolderType: holderType, HolderID: holderID,
			Person: holderType == issueworkflow.HandlerMember,
		})
	}
	out.MergesCode = WorkflowMergesCode(*def)
	if out.Problem == "" && out.MergesCode && !out.HasPerson() && !out.Project.UnattendedMergeAllowed {
		out.Problem = PlaceNoPerson
	}
	return out, nil
}

// SecurityRule is said to every agent that reports or works on a finding.
const SecurityRule = "A finding about security keeps its detail in the task. Never put it in a pull request, a commit message or a branch name of a public repository."

// FindingsInstructions is added to the instructions of a run that reports
// findings, so that an older app shows it as it shows the rest.
func FindingsInstructions(cap int) string {
	return fmt.Sprintf(`

---
How to report what you find

This automation opens tasks only from findings. For each thing worth a task, run:

    multica autopilot finding add --key <key> --severity critical|high|medium|low --title "<one line>" --source "<where you saw it>" --body-file <file>

- The key names the problem, not this run: the same problem must get the same key every time (for example an advisory id and the package it concerns). A key already reported completes the task open for it.
- Report everything; the server keeps the worst first, up to %d new tasks a run, and sums up the rest.
- Do not create issues or comments for findings yourself.
- If nothing is worth a task, report nothing and end by saying what you looked at.
- If you could not do the check, never end as if nothing was found. Run: multica autopilot finding cannot-check --reason "<why>"
- %s
`, cap, SecurityRule)
}

// DraftInstructions is what the run that prepares a draft is asked.
func DraftInstructions(autopilotID, words, timezone string) string {
	if timezone == "" {
		timezone = "UTC"
	}
	return fmt.Sprintf(`Prepare the automation %[1]s from the words of a person, and leave it switched off: they accept it themselves. Do not run the work it describes.

Their words, which are the request to prepare for:

%[2]s

1. Name it and write what each run will be asked to do:
   multica autopilot update %[1]s --title "<short title>" --description "<instructions of a run>"
   Add --mode findings when a run should open a task only when it finds something (the default of this draft), --mode create_issue for a task on every run, --mode run_only for none.
   Pick another agent or project with --agent and --project when the words ask for it.
2. Say when it runs (the person is in %[3]s):
   multica autopilot trigger-add %[1]s --kind schedule --cron "<five fields>" --timezone %[3]s
3. When it can open tasks, read where they can be born and choose:
   multica autopilot road %[1]s --output json
   multica autopilot update %[1]s --studio <workflow id> --lane <lane key>
   A lane where no person acts is refused for work that merges code.

Do not change its status. End by saying what you chose and why, in the language of the words above.`, autopilotID, words, timezone)
}

// DraftRequest is the payload of the run that prepares a draft.
type DraftRequest struct {
	Words    string `json:"words"`
	Timezone string `json:"timezone,omitempty"`
}

// DraftOf is the draft a run prepares, or nil.
func DraftOf(run db.AutopilotRun) *DraftRequest {
	if run.Source != "manual" || len(run.TriggerPayload) == 0 {
		return nil
	}
	var payload struct {
		Draft *DraftRequest `json:"draft"`
	}
	if json.Unmarshal(run.TriggerPayload, &payload) != nil {
		return nil
	}
	return payload.Draft
}

// AutomationIssue is a task an automation opens from a finding.
type AutomationIssue struct {
	Autopilot    db.Autopilot
	ProjectID    pgtype.UUID
	Title        string
	Description  string
	Priority     string
	AssigneeType string
	AssigneeID   pgtype.UUID
	CreatorType  string
	CreatorID    pgtype.UUID
	StudioID     pgtype.UUID
	LaneKey      string
}

// CreateAutomationIssue writes the task inside the caller's transaction, with
// the subscribers of the automation.
func CreateAutomationIssue(ctx context.Context, tx pgx.Tx, qtx *db.Queries, in AutomationIssue) (db.Issue, error) {
	number, err := qtx.IncrementIssueCounter(ctx, in.Autopilot.WorkspaceID)
	if err != nil {
		return db.Issue{}, fmt.Errorf("increment issue counter: %w", err)
	}
	position, err := issueposition.NextTopPosition(ctx, tx, in.Autopilot.WorkspaceID, issueworkflow.StartStatus)
	if err != nil {
		return db.Issue{}, fmt.Errorf("get next issue position: %w", err)
	}
	issue, err := qtx.CreateIssueWithOrigin(ctx, db.CreateIssueWithOriginParams{
		ID:           dbid.NewV7(),
		WorkspaceID:  in.Autopilot.WorkspaceID,
		Title:        util.SanitizeTextForPostgres(in.Title),
		Description:  pgtype.Text{String: util.SanitizeTextForPostgres(in.Description), Valid: true},
		Status:       issueworkflow.StartStatus,
		Priority:     in.Priority,
		AssigneeType: pgtype.Text{String: in.AssigneeType, Valid: in.AssigneeType != ""},
		AssigneeID:   in.AssigneeID,
		CreatorType:  in.CreatorType,
		CreatorID:    in.CreatorID,
		Position:     position,
		Number:       number,
		ProjectID:    in.ProjectID,
		OriginType:   pgtype.Text{String: "autopilot", Valid: true},
		OriginID:     in.Autopilot.ID,
	})
	if err != nil {
		return db.Issue{}, classifyIssueNumberCollision(fmt.Errorf("create issue: %w", err), number)
	}
	if in.StudioID.Valid {
		if issue, err = qtx.SetIssueWorkflowOverride(ctx, db.SetIssueWorkflowOverrideParams{ID: issue.ID, WorkspaceID: issue.WorkspaceID, WorkflowID: in.StudioID}); err != nil {
			return db.Issue{}, fmt.Errorf("set the studio: %w", err)
		}
	}
	if in.LaneKey != "" {
		if issue, err = qtx.SetIssueLane(ctx, db.SetIssueLaneParams{ID: issue.ID, WorkspaceID: issue.WorkspaceID, LaneKey: pgtype.Text{String: in.LaneKey, Valid: true}}); err != nil {
			return db.Issue{}, fmt.Errorf("set the lane: %w", err)
		}
	}
	subscribers, err := qtx.ListAutopilotSubscribers(ctx, in.Autopilot.ID)
	if err != nil {
		return db.Issue{}, fmt.Errorf("list autopilot subscribers: %w", err)
	}
	for _, sub := range subscribers {
		if _, err := qtx.AddIssueSubscriber(ctx, db.AddIssueSubscriberParams{
			IssueID: issue.ID, UserType: sub.UserType, UserID: sub.UserID, Reason: "autopilot",
		}); err != nil {
			return db.Issue{}, fmt.Errorf("add autopilot subscriber to issue: %w", err)
		}
	}
	return issue, nil
}

// HealIssueCounter repairs a workspace counter behind its issues and reports
// whether the create that failed with cause is worth trying again.
func HealIssueCounter(ctx context.Context, q *db.Queries, workspaceID pgtype.UUID, cause error) bool {
	return healIssueCounterAfterCollision(ctx, q, workspaceID, cause)
}

// firstLine is the first line of text that says something.
func firstLine(text string) string {
	for _, line := range strings.Split(text, "\n") {
		if line = strings.TrimSpace(line); line != "" {
			return line
		}
	}
	return ""
}

// DraftTitle names a draft until the agent does.
func DraftTitle(words string) string { return firstRunes(firstLine(words), 80) }
