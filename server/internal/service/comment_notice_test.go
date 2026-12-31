package service

import (
	"encoding/json"
	"testing"

	"github.com/multica-ai/multica/server/internal/dispatch"
)

func TestRuntimeUnusableCodeFollowsTheNotice(t *testing.T) {
	for want, verdict := range map[string]AgentVerdict{
		NoticeRuntimeAccessDenied:   {Reason: dispatch.ReasonRuntimeAccessDenied},
		NoticeRuntimeProfileMissing: {Reason: dispatch.ReasonRuntimeProfileMissing},
		NoticeRuntimeReinstall:      {},
	} {
		if got := RuntimeUnusableCode("id", "Ada", verdict); got.Code != want || got.Values["agent_name"] != "Ada" {
			t.Errorf("code = %+v, want %s", got, want)
		}
	}
	var back CommentNotice
	if err := json.Unmarshal((CommentNotice{Code: NoticeInvocationDenied}).JSON(), &back); err != nil || back.Code != NoticeInvocationDenied {
		t.Fatalf("round trip = %+v, %v", back, err)
	}
	if (CommentNotice{}).JSON() != nil {
		t.Fatal("no code must store nothing")
	}
}
