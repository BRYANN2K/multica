package service

import (
	"slices"
	"testing"

	"github.com/multica-ai/multica/server/internal/issueworkflow"
)

func TestRoadLeavesOutStatusesDefaultOnlyLists(t *testing.T) {
	steps := []issueworkflow.Step{
		{StatusKey: "todo", NextStatusKey: "tri"},
		{StatusKey: "tri"},
		{StatusKey: "in_progress"},
		{StatusKey: "montage"},
		{StatusKey: "essai", Handler: issueworkflow.Handler{Type: issueworkflow.HandlerAgent}},
		{StatusKey: "in_review"},
	}
	road := func(def issueworkflow.Definition) []string {
		var out []string
		for _, s := range def.Steps {
			if !listedOnly(def, s) {
				out = append(out, s.StatusKey)
			}
		}
		return out
	}
	if got := road(issueworkflow.Definition{IsDefault: true, Steps: steps}); !slices.Equal(got, []string{"todo", "tri", "in_progress", "essai", "in_review"}) {
		t.Errorf("Default = %v", got)
	}
	// Every step of a workflow someone made was put there.
	if got := road(issueworkflow.Definition{Steps: steps}); len(got) != len(steps) {
		t.Errorf("own workflow = %v", got)
	}
}
