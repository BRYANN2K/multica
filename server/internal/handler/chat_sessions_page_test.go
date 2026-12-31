package handler

import (
	"fmt"
	"net/http/httptest"
	"testing"
	"time"
)

func TestChatSessionPageOrderAndCursor(t *testing.T) {
	base := time.Date(2030, 1, 1, 0, 0, 0, 0, time.UTC)
	var all []ChatSessionResponse
	for i := range 7 {
		all = append(all, ChatSessionResponse{ID: fmt.Sprintf("plain-%d", i), Title: "Plain", activityAt: base.Add(time.Duration(i) * time.Minute)})
	}
	all = append(all,
		ChatSessionResponse{ID: "unread", Title: "Release notes", UnreadCount: 2, activityAt: base},
		ChatSessionResponse{ID: "waiting", Title: "Déploiement", WaitsForYou: true, activityAt: base},
		ChatSessionResponse{ID: "pinned", Title: "Pinned", Pinned: true, pinnedAt: base},
		// Same instant as plain-6: the ID alone orders them.
		ChatSessionResponse{ID: "plain-6b", Title: "Plain", activityAt: base.Add(6 * time.Minute)},
	)

	var got []string
	page := &chatSessionPage{limit: 3}
	for {
		rows, next := page.cut(all, "all")
		for _, s := range rows {
			got = append(got, s.ID)
		}
		if next == nil {
			break
		}
		key, ok := decodeChatCursor(*next)
		if !ok {
			t.Fatalf("cursor %q does not decode", *next)
		}
		page.after = &key
	}
	want := []string{"pinned", "waiting", "unread", "plain-6b", "plain-6", "plain-5", "plain-4", "plain-3", "plain-2", "plain-1", "plain-0"}
	if fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("order = %v, want %v", got, want)
	}

	rows, next := (&chatSessionPage{limit: 3, search: "dépl"}).cut(all, "all")
	if len(rows) != 1 || rows[0].ID != "waiting" || next != nil {
		t.Fatalf("title search = %v", rows)
	}
	if rows, _ := (&chatSessionPage{limit: 3}).cut(all, "archived"); len(rows) != 0 {
		t.Fatalf("archived = %v", rows)
	}
}

func TestParseChatSessionPageKeepsTheWholeListByDefault(t *testing.T) {
	page, ok := parseChatSessionPage(httptest.NewRecorder(), httptest.NewRequest("GET", "/api/chat/sessions?status=all", nil))
	if !ok || page != nil {
		t.Fatalf("page = %v, ok = %v", page, ok)
	}
	for _, query := range []string{"limit=0", "limit=x", "cursor=%25", "agent_id=nope"} {
		recorder := httptest.NewRecorder()
		if _, ok := parseChatSessionPage(recorder, httptest.NewRequest("GET", "/api/chat/sessions?"+query, nil)); ok || recorder.Code != 400 {
			t.Fatalf("%s: ok = %v, code = %d", query, ok, recorder.Code)
		}
	}
}
