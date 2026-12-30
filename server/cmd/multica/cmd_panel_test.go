package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
)

// panelServer records the last request and answers it.
func panelServer(t *testing.T, status int, answer string) (body *map[string]any, line *string) {
	t.Helper()
	body, line = &map[string]any{}, new(string)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		*line = r.Method + " " + r.URL.Path
		*body = map[string]any{}
		if r.ContentLength > 0 {
			if err := json.NewDecoder(r.Body).Decode(body); err != nil {
				t.Error(err)
			}
		}
		w.WriteHeader(status)
		_, _ = w.Write([]byte(answer))
	}))
	t.Cleanup(srv.Close)
	t.Setenv("MULTICA_SERVER_URL", srv.URL)
	t.Setenv("MULTICA_WORKSPACE_ID", "ws-1")
	t.Setenv("MULTICA_TOKEN", "test-token")
	return body, line
}

func runPanel(t *testing.T, stdin string, args ...string) (string, error) {
	t.Helper()
	var out bytes.Buffer
	cmd := newPanelCommand()
	cmd.SetIn(strings.NewReader(stdin))
	cmd.SetOut(&out)
	cmd.SetErr(&out)
	cmd.SetArgs(args)
	err := cmd.Execute()
	return out.String(), err
}

func TestPanelCreateSendsWhatItReads(t *testing.T) {
	t.Chdir(t.TempDir())
	body, line := panelServer(t, http.StatusCreated, `{"id":"v1"}`)

	const blocks = `[{"type":"note","config":{"text":"hi"}}]`
	if _, err := runPanel(t, blocks, "create", "--title", "Release", "--place", "chat:c1"); err != nil {
		t.Fatal(err)
	}
	sent := *body
	if *line != "POST /api/panel-views" || sent["kind"] != "blocks" || sent["place_kind"] != "chat" || sent["place_id"] != "c1" ||
		len(sent["blocks"].([]any)) != 1 {
		t.Fatalf("%s %+v", *line, sent)
	}

	if err := os.WriteFile("page.html", []byte("<p>ok</p>"), 0o600); err != nil {
		t.Fatal(err)
	}
	if _, err := runPanel(t, "", "create", "--title", "Sketch", "--slot", "overview", "--html-file", "page.html"); err != nil {
		t.Fatal(err)
	}
	sent = *body
	// Without --place the server takes the chat or task of the run.
	if _, named := sent["place_kind"]; named || sent["kind"] != "page" || sent["html"] != "<p>ok</p>" || sent["slot"] != "overview" {
		t.Fatalf("%+v", sent)
	}

	for name, args := range map[string][]string{
		"not blocks": {"create", "--title", "x"},
		"no title":   {"create"},
	} {
		if _, err := runPanel(t, "nonsense", args...); err == nil {
			t.Errorf("%s: no error", name)
		}
	}
}

func TestPanelUpdateDoesNotReadStandardInputUnasked(t *testing.T) {
	body, line := panelServer(t, http.StatusOK, `{"id":"v1"}`)
	if _, err := runPanel(t, `[{"type":"runs"}]`, "update", "v1", "--title", "New"); err != nil {
		t.Fatal(err)
	}
	if *line != "PATCH /api/panel-views/v1" || len(*body) != 1 || (*body)["title"] != "New" {
		t.Fatalf("%s %+v", *line, *body)
	}
	if _, err := runPanel(t, `{"blocks":[{"type":"runs"}]}`, "update", "v1", "--file", "-"); err != nil {
		t.Fatal(err)
	}
	if len((*body)["blocks"].([]any)) != 1 {
		t.Fatalf("%+v", *body)
	}
}

func TestPanelUndoOfTheFirstVersion(t *testing.T) {
	_, line := panelServer(t, http.StatusNoContent, "")
	out, err := runPanel(t, "", "undo", "v1")
	if err != nil || *line != "POST /api/panel-views/v1/undo" || !strings.Contains(out, "removed") {
		t.Fatalf("%s %q %v", *line, out, err)
	}
}

func TestPanelBlocksListsTheCatalog(t *testing.T) {
	out, err := runPanel(t, "", "blocks")
	if err != nil || !strings.Contains(out, "pull_requests") || !strings.Contains(out, "items[{label, message}]") {
		t.Fatalf("%q %v", out, err)
	}
}
