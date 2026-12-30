package service

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/multica-ai/multica/server/internal/testutil"
	"github.com/multica-ai/multica/server/internal/util"
	db "github.com/multica-ai/multica/server/pkg/db/generated"
)

func TestChatWatchMemoryTellsEachChangeOnce(t *testing.T) {
	open := func(edit func(*watchedPullRequest)) watchedPullRequest {
		pr := watchedPullRequest{State: "open", Head: "a", SnapshotHead: "a", Mergeable: "MERGEABLE", Checks: "SUCCESS", Total: 2}
		if edit != nil {
			edit(&pr)
		}
		return pr
	}
	failed := func(runs string) watchedPullRequest {
		return open(func(p *watchedPullRequest) { p.Checks, p.FailedRuns = "FAILURE", runs })
	}
	running := open(func(p *watchedPullRequest) { p.Checks, p.Running = "PENDING", 1 })
	// A failure is news once nothing runs any more, not while the rest goes on.
	failing := open(func(p *watchedPullRequest) { p.Checks, p.Running, p.FailedRuns = "FAILURE", 1, "1" })
	steps := []struct {
		name string
		pr   watchedPullRequest
		want string
	}{
		{"runs", running, ""},
		{"one failed, others run", failing, ""},
		{"settled red", failed("1"), watchFailed},
		{"still red", failed("1"), ""},
		{"red again, the run between was missed", failed("2"), watchFailed},
		{"runs again", running, ""},
		{"same result again", failed("2"), watchFailed},
		{"runs once more", running, ""},
		{"green", open(nil), watchGreen},
		{"still green", open(nil), ""},
		{"new commit, checks of the old one", open(func(p *watchedPullRequest) { p.Head = "b" }), ""},
		{"new commit, green", open(func(p *watchedPullRequest) { p.Head, p.SnapshotHead = "b", "b" }), watchGreen},
		{"conflict", open(func(p *watchedPullRequest) { p.Head, p.SnapshotHead, p.Mergeable = "b", "b", "CONFLICTING" }), watchConflict},
		{"GitHub does not know yet", open(func(p *watchedPullRequest) { p.Head, p.SnapshotHead, p.Mergeable, p.Running = "b", "b", "UNKNOWN", 1 }), ""},
		{"same conflict", open(func(p *watchedPullRequest) { p.Head, p.SnapshotHead, p.Mergeable = "b", "b", "CONFLICTING" }), ""},
		{"no checks at all", open(func(p *watchedPullRequest) { p.Head, p.SnapshotHead, p.Checks, p.Total = "c", "c", "", 0 }), ""},
		{"merged", open(func(p *watchedPullRequest) { p.State = "merged" }), watchMerged},
	}
	m := chatWatchMemory{}
	for _, step := range steps {
		var got string
		if got, m = m.next(step.pr, ChatPullRequestWatch{}); got != step.want {
			t.Fatalf("%s: news = %q, want %q (memory %+v)", step.name, got, step.want, m)
		}
	}
	if !m.over() {
		t.Fatal("a merged pull request must end the watch")
	}

	clean := open(func(p *watchedPullRequest) { p.Checks, p.Total, p.MergeState = "", 0, "CLEAN" })
	if got, _ := (chatWatchMemory{}).next(clean, ChatPullRequestWatch{Merge: &ChatPullRequestApproval{HeadSHA: "a"}}); got != watchGreen {
		t.Fatalf("an approved pull request without checks = %q, want it merged", got)
	}
	if got, _ := (chatWatchMemory{}).next(clean, ChatPullRequestWatch{Merge: &ChatPullRequestApproval{HeadSHA: "old"}}); got != "" {
		t.Fatalf("an approval of another commit = %q, want nothing", got)
	}
}

func TestChatPullRequestWatchSettings(t *testing.T) {
	if got := ParseChatPullRequestWatchSettings([]byte(`{"chat_pull_request_watch":{"on_open":false,"rerun":3}}`)); got.OnOpen || got.Rerun != 3 || got.Days != 7 || got.MaxTurns != 6 {
		t.Fatalf("partial settings = %+v", got)
	}
	if got := ParseChatPullRequestWatchSettings([]byte(`{"chat_pull_request_watch":{"rerun":99}}`)); got != defaultChatPullRequestWatchSettings() {
		t.Fatalf("invalid settings = %+v", got)
	}
	if ValidateChatPullRequestWatchSettings(map[string]any{"chat_pull_request_watch": map[string]any{"days": 90}}) == nil {
		t.Fatal("a watch longer than a wakeup was accepted")
	}
}

type watchFixture struct {
	*chatWakeupFixture
	pr string
}

func newWatchFixture(t *testing.T) *watchFixture {
	t.Helper()
	f := &watchFixture{chatWakeupFixture: newChatWakeupFixture(t)}
	f.fx.Cleanup(t, "DELETE FROM chat_pull_request WHERE chat_session_id = $1", f.session)
	f.pr = f.fx.Insert(t, "github_pull_request", testutil.Cols{
		"workspace_id": f.fx.WorkspaceID, "installation_id": 0, "repo_owner": "Acme", "repo_name": "Shop", "pr_number": 7,
		"title": "Staging update", "state": "open", "html_url": "https://github.com/Acme/Shop/pull/7",
		"pr_created_at": "2026-01-01T00:00:00Z", "pr_updated_at": "2026-01-01T00:00:00Z",
		"head_sha": "head", "snapshot_head_sha": "head", "api_mergeable": "MERGEABLE",
	})
	f.fx.Cleanup(t, "DELETE FROM github_pull_request_check_run WHERE pr_id=$1", f.pr)
	return f
}

func (f *watchFixture) checks(t *testing.T, rollup, status, conclusion, run string) {
	t.Helper()
	f.fx.Exec(t, "DELETE FROM github_pull_request_check_run WHERE pr_id=$1", f.pr)
	f.fx.Exec(t, `INSERT INTO github_pull_request_check_run(pr_id,head_sha,ordinal,name,status,conclusion,details_url)
		SELECT id, snapshot_head_sha, 0, 'test (2)', $2, NULLIF($3,''), $4 FROM github_pull_request WHERE id=$1`, f.pr, status, conclusion, run)
	f.fx.Exec(t, "UPDATE github_pull_request SET checks_rollup_state=$2 WHERE id=$1", f.pr, rollup)
}

func (f *watchFixture) look(t *testing.T, w db.ChatWakeup) db.ChatWakeup {
	t.Helper()
	f.dueNow(t, w.ID)
	return f.process(t, w.ID)
}

func (f *watchFixture) endTurn(t *testing.T, w db.ChatWakeup) {
	t.Helper()
	f.fx.Exec(t, "UPDATE agent_task_queue SET status='completed', completed_at=now() WHERE id=$1", w.LastTaskID)
}

func (f *watchFixture) set(t *testing.T, in ChatPullRequestWatchInput) (db.ChatWakeup, error) {
	t.Helper()
	in.Repo, in.Number = "acme/shop", 7
	return f.svc.SetWatch(context.Background(), f.source.ChatSessionID, util.MustParseUUID(f.fx.UserID), db.AgentTaskQueue{}, in)
}

func TestChatPullRequestWatchFollowsUntilMerged(t *testing.T) {
	f := newWatchFixture(t)
	ctx := context.Background()
	f.checks(t, "FAILURE", "completed", "failure", "run-1")
	w, err := f.set(t, ChatPullRequestWatchInput{})
	if err != nil {
		t.Fatal(err)
	}
	if w.Title != "#7 Staging update" || w.ExpiresAt.Time.Before(f.clock.Add(6*24*time.Hour)) {
		t.Fatalf("watch = %+v", w)
	}
	// What the person saw when they switched it on is not news.
	if got := f.look(t, w); got.LastTaskID.Valid || got.Status != "active" {
		t.Fatalf("the watch told what already held: %+v", got)
	}

	f.checks(t, "PENDING", "in_progress", "", "run-2")
	f.look(t, w)
	f.checks(t, "FAILURE", "completed", "failure", "run-2")
	first := f.look(t, w)
	task, input := f.turn(t, first)
	if first.Status != "active" || !strings.Contains(input.Content, "gh run rerun") || strings.Contains(input.Content, "You may repair") {
		t.Fatalf("first failure = %+v\n%s", first, input.Content)
	}
	if _, err := f.svc.CheckIn(ctx, task, w.ID, "test (2) runs again"); err != nil {
		t.Fatalf("check in: %v", err)
	}
	reply, _ := json.Marshal(map[string]any{"output": "Running it again."})
	if row, err := f.svc.Tasks.writeChatCompletionOutcome(ctx, f.q, task, reply); err != nil || row != nil {
		t.Fatalf("a quiet turn wrote a reply: %+v %v", row, err)
	}
	f.endTurn(t, first)

	f.checks(t, "FAILURE", "completed", "failure", "run-3")
	second := f.look(t, w)
	if second.LastTaskID == first.LastTaskID {
		t.Fatal("the second failure was not told")
	}
	if _, input := f.turn(t, second); strings.Contains(input.Content, "gh run rerun") {
		t.Fatalf("the rerun budget is spent, yet the turn reruns:\n%s", input.Content)
	}
	f.endTurn(t, second)

	f.fx.Exec(t, "UPDATE github_pull_request SET state='merged', merged_at=now()+interval '1 minute' WHERE id=$1", f.pr)
	last := f.look(t, w)
	if last.Status != "fired" || last.LastTaskID == second.LastTaskID {
		t.Fatalf("after the merge = %+v, want one last turn", last)
	}
	if _, input := f.turn(t, last); !strings.Contains(input.Content, "last turn of the watch") {
		t.Fatalf("merge input:\n%s", input.Content)
	}
}

func TestChatPullRequestWatchMergeApprovalHoldsForOneCommit(t *testing.T) {
	f := newWatchFixture(t)
	f.checks(t, "PENDING", "in_progress", "", "run-1")
	stale := "older"
	if _, err := f.set(t, ChatPullRequestWatchInput{MergeHead: &stale}); !errors.Is(err, ErrChatWakeupInput) {
		t.Fatalf("approval of a commit no longer on the branch: %v", err)
	}
	head := "head"
	w, err := f.set(t, ChatPullRequestWatchInput{MergeHead: &head})
	if err != nil {
		t.Fatal(err)
	}
	// A second change keeps the approval and the same watch.
	repair := true
	again, err := f.set(t, ChatPullRequestWatchInput{Repair: &repair})
	if err != nil || again.ID != w.ID {
		t.Fatalf("changed watch = %+v, %v", again, err)
	}
	if got := pullRequestWatch(again); got.Merge == nil || got.Merge.HeadSHA != "head" || !got.Repair || got.Rerun != 1 {
		t.Fatalf("options after a change = %+v", got)
	}
	f.checks(t, "SUCCESS", "completed", "success", "run-1")
	green := f.look(t, w)
	if _, input := f.turn(t, green); !strings.Contains(input.Content, "gh pr merge 7 -R acme/shop --match-head-commit head") {
		t.Fatalf("approved green input:\n%s", input.Content)
	}
	f.endTurn(t, green)

	f.fx.Exec(t, "UPDATE github_pull_request SET head_sha='next', snapshot_head_sha='next' WHERE id=$1", f.pr)
	f.checks(t, "SUCCESS", "completed", "success", "run-2")
	if _, input := f.turn(t, f.look(t, w)); strings.Contains(input.Content, "gh pr merge") || !strings.Contains(input.Content, "Do not merge") {
		t.Fatalf("an approval survived a new commit:\n%s", input.Content)
	}
}

func TestChatPullRequestWatchEndsQuietly(t *testing.T) {
	f := newWatchFixture(t)
	f.checks(t, "PENDING", "in_progress", "", "run-1")
	w, err := f.set(t, ChatPullRequestWatchInput{})
	if err != nil {
		t.Fatal(err)
	}
	f.at(w.ExpiresAt.Time.Add(time.Minute))
	if got := f.look(t, w); got.Status != "expired" || got.LastTaskID.Valid {
		t.Fatalf("deadline = %+v, want an end without a turn", got)
	}

	// The turn that merged the pull request tells how it went; the watch does not repeat it.
	f.at(time.Now())
	if w, err = f.set(t, ChatPullRequestWatchInput{}); err != nil {
		t.Fatal(err)
	}
	f.fx.Exec(t, "UPDATE agent_task_queue SET started_at=now()-interval '5 minutes' WHERE id=$1", f.source.ID)
	f.fx.Exec(t, "UPDATE github_pull_request SET state='merged', merged_at=now()-interval '1 minute' WHERE id=$1", f.pr)
	if got := f.look(t, w); got.Status != "fired" || got.LastTaskID.Valid {
		t.Fatalf("merged by this conversation = %+v, want an end without a turn", got)
	}
}

func TestChatPullRequestWatchStopsAtItsTurnLimit(t *testing.T) {
	f := newWatchFixture(t)
	f.fx.Exec(t, `UPDATE workspace SET settings='{"chat_pull_request_watch":{"max_turns":1}}' WHERE id=$1`, f.fx.WorkspaceID)
	f.checks(t, "PENDING", "in_progress", "", "run-1")
	w, err := f.set(t, ChatPullRequestWatchInput{})
	if err != nil {
		t.Fatal(err)
	}
	f.checks(t, "FAILURE", "completed", "failure", "run-1")
	first := f.look(t, w)
	f.endTurn(t, first)
	f.checks(t, "FAILURE", "completed", "failure", "run-2")
	if got := f.look(t, w); got.Status != "fired" || got.EndReason.String != "turn_limit" || got.LastTaskID != first.LastTaskID {
		t.Fatalf("after the limit = %+v", got)
	}
}

func TestChatPullRequestOpenedByAnAgentIsWatched(t *testing.T) {
	f := newWatchFixture(t)
	ctx := context.Background()
	f.checks(t, "PENDING", "in_progress", "", "run-1")
	active := func() int {
		return f.fx.Count(t, "SELECT count(*) FROM chat_wakeup WHERE chat_session_id=$1 AND status='active'", f.session)
	}
	if err := f.svc.WatchOpened(ctx, f.source, "Acme", "Shop", 7, false); err != nil || active() != 0 {
		t.Fatalf("a pull request only touched: err=%v watches=%d", err, active())
	}
	f.fx.Exec(t, `UPDATE workspace SET settings='{"chat_pull_request_watch":{"on_open":false}}' WHERE id=$1`, f.fx.WorkspaceID)
	if err := f.svc.WatchOpened(ctx, f.source, "Acme", "Shop", 7, true); err != nil || active() != 0 {
		t.Fatalf("switched off: err=%v watches=%d", err, active())
	}
	f.fx.Exec(t, `UPDATE workspace SET settings='{}' WHERE id=$1`, f.fx.WorkspaceID)
	for range 2 {
		if err := f.svc.WatchOpened(ctx, f.source, "Acme", "Shop", 7, true); err != nil || active() != 1 {
			t.Fatalf("opened: err=%v watches=%d", err, active())
		}
	}
	// The agent cannot add a second watch, nor approve a merge by itself.
	for _, watch := range []map[string]any{nil, {"max_turns": 5, "merge": map[string]any{"head_sha": "head"}}} {
		cond, _ := json.Marshal(map[string]any{"type": "pull_request", "repo": "acme/shop", "number": 7, "event": "watch", "watch": watch})
		if _, err := f.svc.Create(ctx, f.source, ChatWakeupInput{Title: "Watch", Instruction: "Follow it", Condition: cond}); !errors.Is(err, ErrChatWakeupInput) {
			t.Fatalf("watch %v: err = %v", watch, err)
		}
	}
	rows, err := f.q.ListChatPullRequests(ctx, f.source.ChatSessionID)
	if err != nil || len(rows) != 1 || !rows[0].Opened || rows[0].Title.String != "Staging update" || rows[0].ChecksRunning != 1 {
		t.Fatalf("pull requests of the chat = %+v, %v", rows, err)
	}
}
