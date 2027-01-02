package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/spf13/cobra"
	"github.com/spf13/pflag"
)

// An agent reads the refusal from the command's error.
func TestIssueLaneSaysWhyItWasRefused(t *testing.T) {
	const sentence = "this task waits for a person, so it was not put on that lane"
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet {
			_ = json.NewEncoder(w).Encode(map[string]any{"id": handoffIssueID, "identifier": "WRK-1"})
			return
		}
		w.WriteHeader(http.StatusConflict)
		_ = json.NewEncoder(w).Encode(map[string]any{"error": sentence, "code": "waits_for_person"})
	}))
	t.Cleanup(srv.Close)
	t.Setenv("MULTICA_SERVER_URL", srv.URL)
	t.Setenv("MULTICA_WORKSPACE_ID", "ws-1")
	t.Setenv("MULTICA_TOKEN", "test-token")
	cmd := &cobra.Command{Use: "lane"}
	cmd.Flags().Bool("clear", false, "")
	err := runIssueLane(cmd, []string{handoffIssueID, "kurz"})
	if err == nil || !strings.Contains(err.Error(), sentence) {
		t.Fatalf("error = %v", err)
	}
}

// An agent's change that loosens a person's step can be saved as a draft: the
// whole workflow with the change, over nobody's draft.
func TestWorkflowUpdateSavesADraft(t *testing.T) {
	var line string
	var sent map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			line = r.Method + " " + r.URL.Path
			_ = json.NewDecoder(r.Body).Decode(&sent)
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"id": handoffWorkflowID, "name": "Atelier", "version": "v1", "owner_id": "x",
			"steps": []map[string]any{{"status_key": "todo"}}, "lanes": []map[string]any{{"key": "kurz", "name": "Kurz"}}})
	}))
	t.Cleanup(srv.Close)
	t.Setenv("MULTICA_SERVER_URL", srv.URL)
	t.Setenv("MULTICA_WORKSPACE_ID", "ws-1")
	t.Setenv("MULTICA_TOKEN", "test-token")
	set := func(name, value string) {
		t.Helper()
		flag := workflowUpdateCmd.Flags().Lookup(name)
		if err := workflowUpdateCmd.Flags().Set(name, value); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { _ = flag.Value.Set(flag.DefValue); flag.Changed = false })
	}
	set("draft", "true")
	set("description", "Neu")
	if err := runWorkflowUpdate(workflowUpdateCmd, []string{handoffWorkflowID}); err != nil {
		t.Fatal(err)
	}
	if line != "PUT /api/issue-workflows/"+handoffWorkflowID+"/draft" || sent["description"] != "Neu" || sent["name"] != "Atelier" ||
		sent["base_version"] != "v1" || sent["base_draft_version"] != "" || sent["steps"] == nil || sent["lanes"] == nil || sent["owner_id"] != nil {
		t.Fatalf("%s %v", line, sent)
	}
}

func TestIssueCaseSetNamesWhatItRecords(t *testing.T) {
	var sent map[string][]map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet {
			_ = json.NewDecoder(r.Body).Decode(&sent)
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"id": handoffIssueID, "identifier": "WRK-1"})
	}))
	t.Cleanup(srv.Close)
	t.Setenv("MULTICA_SERVER_URL", srv.URL)
	t.Setenv("MULTICA_WORKSPACE_ID", "ws-1")
	t.Setenv("MULTICA_TOKEN", "test-token")
	run := func(flags ...string) error {
		cmd := &cobra.Command{Use: "set"}
		cmd.Flags().AddFlagSet(issueCaseSetCmd.Flags())
		issueCaseSetCmd.Flags().VisitAll(func(f *pflag.Flag) { _ = f.Value.Set(f.DefValue); f.Changed = false })
		if err := cmd.ParseFlags(flags); err != nil {
			t.Fatal(err)
		}
		return runIssueCaseSet(cmd, []string{handoffIssueID})
	}
	if err := run("--case", "Twice", "--result", "fail", "--blocking"); err != nil {
		t.Fatal(err)
	}
	if got := sent["verdicts"][0]; got["kind"] != "case" || got["result"] != "fail" || got["blocking"] != true {
		t.Fatalf("sent = %v", got)
	}
	if err := run("--annoyance", "It moves"); err != nil {
		t.Fatal(err)
	}
	if got := sent["verdicts"][0]; got["kind"] != "annoyance" || got["criterion"] != "It moves" {
		t.Fatalf("sent = %v", got)
	}
	for _, flags := range [][]string{{}, {"--case", "a"}, {"--case", "a", "--annoyance", "b"}, {"--case", "a", "--result", "pass", "--blocking"}, {"--annoyance", "b", "--result", "fail"}} {
		if run(flags...) == nil {
			t.Errorf("%v was accepted", flags)
		}
	}
}
