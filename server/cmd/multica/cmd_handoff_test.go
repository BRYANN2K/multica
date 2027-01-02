package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"

	"github.com/spf13/cobra"
)

const (
	handoffIssueID    = "11111111-1111-4111-8111-111111111111"
	handoffWorkflowID = "22222222-2222-4222-8222-222222222222"
	handoffProjectID  = "33333333-3333-4333-8333-333333333333"
)

func TestHandoffCommands(t *testing.T) {
	t.Chdir(t.TempDir())
	var line string
	var sent map[string]any
	answer := `{"created":true,"reopened":true,"waiting":true,"issue":{"identifier":"WRK-8","title":"Neu"},"results":[{"key":"k","created":false,"issue":{"identifier":"WRK-9"}}]}`
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method == http.MethodGet && !strings.HasSuffix(r.URL.Path, "/handoffs") && !strings.HasSuffix(r.URL.Path, "/versions") {
			id := r.URL.Path[strings.LastIndex(r.URL.Path, "/")+1:]
			_ = json.NewEncoder(w).Encode(map[string]any{"id": id, "name": "Zeichenraum", "identifier": "WRK-1"})
			return
		}
		line, sent = r.Method+" "+r.URL.Path, nil
		if r.Method != http.MethodGet {
			_ = json.NewDecoder(r.Body).Decode(&sent)
		}
		_, _ = w.Write([]byte(answer))
	}))
	t.Cleanup(srv.Close)
	t.Setenv("MULTICA_SERVER_URL", srv.URL)
	t.Setenv("MULTICA_WORKSPACE_ID", "ws-1")
	t.Setenv("MULTICA_TOKEN", "test-token")
	run := func(stdin string, args ...string) (string, error) {
		root := &cobra.Command{Use: "t", SilenceUsage: true, SilenceErrors: true}
		root.AddCommand(newIssueHandoffCommands()...)
		root.AddCommand(newProjectVersionCommands()...)
		var out bytes.Buffer
		root.SetIn(strings.NewReader(stdin))
		root.SetOut(&out)
		root.SetArgs(args)
		err := root.Execute()
		return out.String(), err
	}
	if err := os.WriteFile("contract.json", []byte(`{"criteria":[{"number":"AC-1","text":"x"}]}`), 0o600); err != nil {
		t.Fatal(err)
	}

	for _, tc := range []struct {
		args              []string
		stdin, line, body string
		out               string
	}{
		{args: []string{"pass", handoffIssueID, "--workflow", handoffWorkflowID, "--lane", "kurz", "--contract-file", "contract.json"},
			line: "POST /api/issues/" + handoffIssueID + "/handoffs",
			body: `{"contract":{"criteria":[{"number":"AC-1","text":"x"}]},"lane_key":"kurz","workflow_id":"` + handoffWorkflowID + `"}`,
			out:  "WRK-8 in Zeichenraum (created)."},
		{args: []string{"findings", handoffIssueID, "--file", "-", "--while-open"}, stdin: `[{"key":"k"}]`,
			line: "POST /api/issues/" + handoffIssueID + "/findings", body: `{"findings":[{"key":"k"}],"while_open":true}`, out: "already there"},
		{args: []string{"ask-back", handoffIssueID, "--question", "Und?"},
			line: "POST /api/issues/" + handoffIssueID + "/ask-back", body: `{"question":"Und?"}`, out: "Asked WRK-8, open again; this issue waits for it."},
		{args: []string{"handoffs", handoffIssueID, "--output", "json"}, line: "GET /api/issues/" + handoffIssueID + "/handoffs", body: `null`, out: "WRK-8"},
		{args: []string{"prepare-version", handoffProjectID, "--road", "weit"},
			line: "POST /api/projects/" + handoffProjectID + "/versions", body: `{"road_key":"weit"}`, out: "WRK-8 Neu (created)."},
		{args: []string{"versions", handoffProjectID}, line: "GET /api/projects/" + handoffProjectID + "/versions", body: `null`, out: "ROAD"},
		{args: []string{"delivery", handoffProjectID, "--version-workflow", "none", "--reopen-forbidden=false"},
			line: "PUT /api/projects/" + handoffProjectID + "/delivery", body: `{"reopen_forbidden":false,"version_workflow_id":null}`, out: "created"},
	} {
		out, err := run(tc.stdin, tc.args...)
		if err != nil {
			t.Fatalf("%v: %v", tc.args, err)
		}
		body, _ := json.Marshal(sent)
		if line != tc.line || string(body) != tc.body || !strings.Contains(out, tc.out) {
			t.Errorf("%v\n sent %s %s\n want %s %s\n said %q", tc.args, line, body, tc.line, tc.body, out)
		}
	}
	for _, args := range [][]string{
		{"pass", handoffIssueID}, {"findings", handoffIssueID}, {"ask-back", handoffIssueID}, {"delivery", handoffProjectID},
	} {
		if _, err := run("", args...); err == nil {
			t.Errorf("%v was accepted", args)
		}
	}
}
