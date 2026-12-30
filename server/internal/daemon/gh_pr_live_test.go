package daemon

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"testing"
)

func TestParseGHPRViewJSON_KeepsTheLatestRunOfEachCheck(t *testing.T) {
	raw := []byte(`{"number":194,"title":"t","state":"OPEN","url":"https://github.com/acme/shop/pull/194","headRefOid":"abc","statusCheckRollup":[
		{"__typename":"CheckRun","workflowName":"CI","name":"test (2)","status":"COMPLETED","conclusion":"FAILURE","startedAt":"2026-12-30T10:00:00Z"},
		{"__typename":"CheckRun","workflowName":"CI","name":"test (2)","status":"IN_PROGRESS","conclusion":"","startedAt":"2026-12-30T11:00:00Z"},
		{"__typename":"CheckRun","workflowName":"Nightly","name":"test (2)","status":"COMPLETED","conclusion":"SUCCESS","startedAt":"2026-12-30T09:00:00Z"},
		{"__typename":"CheckRun","workflowName":"CI","name":"lint","status":"COMPLETED","conclusion":"SUCCESS","startedAt":"2026-12-30T10:00:00Z"},
		{"__typename":"StatusContext","context":"deploy","state":"SUCCESS"}]}`)
	item, ok := ParseGHPRViewJSON(raw, "", "")
	if !ok || len(item.CheckRuns) != 4 || item.ChecksRollupState != "PENDING" {
		t.Fatalf("checks = %+v, rollup %q, want the older failed run left out", item.CheckRuns, item.ChecksRollupState)
	}
}

func TestLiveLocalPRPoll_ReadsLivePullRequestsUntilNoneIsLeft(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("unix fake gh script")
	}
	tmp := t.TempDir()
	fakeBin := filepath.Join(tmp, "bin")
	if err := os.MkdirAll(fakeBin, 0o755); err != nil {
		t.Fatal(err)
	}
	script := "#!/bin/sh\nprintf '{\"number\":%s,\"title\":\"ok\",\"state\":\"OPEN\",\"url\":\"https://github.com/acme/shop/pull/%s\",\"headRefOid\":\"sha\",\"statusCheckRollup\":[]}' \"$3\" \"$3\"\n"
	if err := os.WriteFile(filepath.Join(fakeBin, "gh"), []byte(script), 0o755); err != nil {
		t.Fatal(err)
	}
	t.Setenv("PATH", fakeBin)

	var mu sync.Mutex
	prs := []LocalGitHubPRItem{{RepoOwner: "acme", RepoName: "shop", Number: 1}, {RepoOwner: "acme", RepoName: "shop", Number: 2, Live: true}}
	var asked []string
	var read []int32
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		if r.Method == http.MethodGet {
			asked = append(asked, r.URL.Query().Get("live"))
			_ = json.NewEncoder(w).Encode(map[string]any{"pull_requests": prs})
			return
		}
		var body struct {
			PullRequests []SyncGitHubPRItem `json:"pull_requests"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		for _, pr := range body.PullRequests {
			read = append(read, pr.Number)
		}
		_, _ = w.Write([]byte(`{}`))
	}))
	t.Cleanup(srv.Close)
	d := New(Config{ServerBaseURL: srv.URL, WorkspacesRoot: filepath.Join(tmp, "ws")}, discardLogger())
	d.client = NewClient(srv.URL)
	d.workspaces["ws-1"] = newWorkspaceState("ws-1", nil, "v1", nil, nil)
	ctx := context.Background()

	d.pollLiveLocalPRsOnce(ctx)
	if len(asked) != 0 {
		t.Fatalf("nothing is live, yet the server was asked %d time(s)", len(asked))
	}
	// The normal poll finds a live one and hands the workspace to the quick loop.
	d.pollLocalGitHubPRsOnce(ctx)
	read = nil
	// This server does not know the filter: only the live one is read.
	d.pollLiveLocalPRsOnce(ctx)
	if len(asked) != 2 || asked[1] != "1" || len(read) != 1 || read[0] != 2 {
		t.Fatalf("quick poll asked %v and read %v", asked, read)
	}
	prs = nil
	d.pollLiveLocalPRsOnce(ctx)
	d.pollLiveLocalPRsOnce(ctx)
	if len(asked) != 3 {
		t.Fatalf("the quick poll went on with nothing live: %v", asked)
	}
	d.markLocalPRsLive("ws-1")
	d.pollLiveLocalPRsOnce(ctx)
	if len(asked) != 4 {
		t.Fatal("a hint did not start the quick poll again")
	}
}
