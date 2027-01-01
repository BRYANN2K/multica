package execenv

import (
	"strings"
	"testing"
)

func TestBriefNamesTheProjectDesignCanvas(t *testing.T) {
	t.Parallel()

	ctx := TaskContextForEnv{
		IssueID: "i-1", AgentName: "Eve", AgentID: "eve-1",
		ProjectID: "p-1", ProjectTitle: "Site",
		ProjectResources: []ProjectResourceForEnv{{
			ResourceType: "design_canvas",
			ResourceRef:  []byte(`{"url":"https://design.example.com/c/ab-C_1","workflow_id":"11111111-2222-3333-4444-555555555555"}`),
			Label:        "Screens",
		}},
	}

	out := buildMetaSkillContent("claude", ctx)
	want := "**Design canvas**: https://design.example.com/c/ab-C_1 — Screens"
	if !strings.Contains(out, want) {
		t.Errorf("brief should contain %q; got:\n%s", want, out)
	}
}
