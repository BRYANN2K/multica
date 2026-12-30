package main

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestChatWakeupWatchFlags(t *testing.T) {
	var sent map[string]any
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		sent = nil
		_ = json.NewDecoder(r.Body).Decode(&sent)
		_ = json.NewEncoder(w).Encode(map[string]any{"id": "wake"})
	}))
	defer srv.Close()
	t.Setenv("MULTICA_SERVER_URL", srv.URL)
	t.Setenv("MULTICA_WORKSPACE_ID", "ws-1")
	t.Setenv("MULTICA_TOKEN", "mat_test")
	run := func(args ...string) error {
		cmd := newChatWakeupCommand()
		cmd.SetArgs(append([]string{"create", "--title", "PR", "--instruction", "Follow it"}, args...))
		cmd.SilenceUsage, cmd.SilenceErrors = true, true
		return cmd.Execute()
	}
	for want, args := range map[string][]string{
		`{"event":"watch","number":7,"repo":"acme/shop","type":"pull_request"}`:                         {"--until-pr", "acme/shop#7:watch"},
		`{"event":"watch","number":7,"repo":"acme/shop","type":"pull_request","watch":{"repair":true}}`: {"--until-pr", "acme/shop#7:watch", "--repair"},
	} {
		if err := run(args...); err != nil {
			t.Fatalf("%v: %v", args, err)
		}
		if got, _ := json.Marshal(sent["condition"]); string(got) != want {
			t.Errorf("%v sent %s, want %s", args, got, want)
		}
	}
	for _, bad := range [][]string{{"--until-pr", "acme/shop#7:checks", "--repair"}, {"--repair", "--after", "1h"}, {"--until-pr", "acme/shop#7:reviews"}} {
		if err := run(bad...); err == nil {
			t.Errorf("%v accepted", bad)
		}
	}
}
