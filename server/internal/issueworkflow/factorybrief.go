package issueworkflow

import (
	"fmt"
	"strings"
)

// writeFactoryNotes tells the assignee what the status map cannot: the lanes
// and how to sort the task, what a gated step does by itself, and how to
// record a check. A workflow without any of it adds nothing.
func writeFactoryNotes(b *strings.Builder, in BriefInput, step Step) {
	writeLaneNotes(b, in)
	if step.Gate == GateChecks {
		b.WriteString("\nThis step waits for the checks of the task's pull request: the task moves on by itself when they pass, and goes back when they fail. Do not move it on for them.\n")
	}
	id := in.IssueIdentifier
	if step.Gate == GateChecks || step.BackStatusKey != "" {
		fmt.Fprintf(b, "\nRecord a verdict for each acceptance criterion you check: multica issue verdict set %s --criterion \"<the criterion as written>\" --result pass|fail|unknown --note \"<evidence>\". `multica issue verdict list %[1]s` shows what was checked before. While you check one, record it with --result running: a person watching sees which.\n", id)
	}
	if step.View == viewCriteria || step.View == viewPreview {
		fmt.Fprintf(b, "\nRecord each case you try beyond the criteria: multica issue case set %s --case \"<what you try>\" --result todo|running|pass|fail --note \"<what you saw>\". Plan them with todo first. Add --blocking to a failed case the task cannot go on with.\n", id)
	}
	if step.View == viewPreview {
		fmt.Fprintf(b, "What works but bothers whoever uses it: multica issue case set %s --annoyance \"<what bothers>\" --note \"<where>\".\n", id)
	}
	if step.View == viewChanges && in.reviewAhead() {
		fmt.Fprintf(b, "\nSay in one sentence what changes for the person who uses the product; the review opens on it: multica issue metadata set %s --key %s --type string --value \"<one sentence>\". Nothing changes for them: say that.\n", id, MetadataUserChange)
	}
	if step.View == viewRelease {
		fmt.Fprintf(b, "\nWhat customers will read of the version goes in a section of its own, in their words: multica issue dossier set %s %s --title \"<its title>\" --content-file <file>. Never repeat the criteria there.\n", id, SectionCustomers)
	}
}

// reviewAhead reports whether the task's way goes through a review.
func (in BriefInput) reviewAhead() bool {
	for _, s := range in.Workflow.Steps {
		if s.View == viewReview {
			return true
		}
	}
	return false
}

func writeLaneNotes(b *strings.Builder, in BriefInput) {
	if len(in.Workflow.Lanes) == 0 {
		return
	}
	steps := in.Workflow.full
	if steps == nil {
		steps = in.Workflow.Steps
	}
	b.WriteString("\nLanes of this workflow. A task takes one and skips the steps its lane does not go through:\n")
	for _, lane := range in.Workflow.Lanes {
		fmt.Fprintf(b, "- `%s` %s", lane.Key, briefLine(lane.Name))
		if rule := briefLine(lane.Rule); rule != "" {
			fmt.Fprintf(b, ": %s", strings.TrimRight(rule, "."))
		}
		skipped := []string{}
		for _, s := range steps {
			if !s.Takes(lane.Key) {
				skipped = append(skipped, fmt.Sprintf("`%s`", s.StatusKey))
			}
		}
		if len(skipped) > 0 {
			fmt.Fprintf(b, ". Skips %s", strings.Join(skipped, ", "))
		}
		b.WriteString(".\n")
	}
	if in.Workflow.LaneSorted {
		fmt.Fprintf(b, "This task is on `%s`, and the status map shows that lane. If it was sorted wrongly: multica issue lane %s <lane>\n", in.Workflow.Lane, in.IssueIdentifier)
		return
	}
	fmt.Fprintf(b, "Nobody sorted this task yet; the status map shows `%s`. Pick the lane whose rule fits and set it before you move the task on: multica issue lane %s <lane>\n", in.Workflow.Lane, in.IssueIdentifier)
}
