package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/spf13/cobra"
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
