package handler

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestValidateDesignCanvasRef(t *testing.T) {
	valid := []struct{ in, want string }{
		{`{"url":"https://design.example.com/c/ab-C_1"}`, `{"url":"https://design.example.com/c/ab-C_1"}`},
		{`{"url":" HTTPS://Design.Example.com:443/c/a_b-c/?frame=f1#x "}`, `{"url":"https://design.example.com/c/a_b-c"}`},
		{`{"url":"http://design.example.com:8443/c/a?element=e"}`, `{"url":"http://design.example.com:8443/c/a"}`},
		{`{"url":"http://[::1]:80/c/a"}`, `{"url":"http://[::1]/c/a"}`},
		{
			`{"url":"https://example.com/c/a","workflow_id":"11111111-2222-3333-4444-55555555ABCD"}`,
			`{"url":"https://example.com/c/a","workflow_id":"11111111-2222-3333-4444-55555555abcd"}`,
		},
		{`{"url":"https://example.com/c/a","workflow_id":""}`, `{"url":"https://example.com/c/a"}`},
	}
	for _, tc := range valid {
		got, err := validateAndNormalizeResourceRef("design_canvas", json.RawMessage(tc.in))
		if err != nil || string(got) != tc.want {
			t.Errorf("%s: got %s, %v; want %s", tc.in, got, err, tc.want)
		}
	}

	invalid := []string{
		`{}`,
		`[]`,
		`{"url":"not a url"}`,
		`{"url":"ftp://example.com/c/a"}`,
		`{"url":"https://user:pw@example.com/c/a"}`,
		`{"url":"https://example.com"}`,
		`{"url":"https://example.com/c/"}`,
		`{"url":"https://example.com/c/a/proto"}`,
		`{"url":"https://example.com/c/a%20b"}`,
		`{"url":"https://example.com/x/c/a"}`,
		`{"url":"https://example.com:99999/c/a"}`,
		`{"url":"https://example.com/c/a","workflow_id":"studio"}`,
	}
	for _, in := range invalid {
		if got, err := validateAndNormalizeResourceRef("design_canvas", json.RawMessage(in)); err == nil {
			t.Errorf("%s: accepted as %s", in, got)
		}
	}
}

func TestProjectResourceDesignCanvasLifecycle(t *testing.T) {
	project := createTestProjectForResources(t, "Design canvas project")

	w := httptest.NewRecorder()
	req := newRequest("POST", "/api/projects/"+project.ID+"/resources", map[string]any{
		"resource_type": "design_canvas",
		"resource_ref":  map[string]any{"url": "https://design.example.com/c/ab-C_1?frame=f1"},
	})
	testHandler.CreateProjectResource(w, withURLParam(req, "id", project.ID))
	if w.Code != http.StatusCreated {
		t.Fatalf("create: expected 201, got %d: %s", w.Code, w.Body.String())
	}
	var created ProjectResourceResponse
	if err := json.NewDecoder(w.Body).Decode(&created); err != nil {
		t.Fatalf("decode: %v", err)
	}
	var ref designCanvasRef
	if err := json.Unmarshal(created.ResourceRef, &ref); err != nil {
		t.Fatalf("decode resource_ref: %v", err)
	}
	if ref.URL != "https://design.example.com/c/ab-C_1" {
		t.Errorf("url = %q", ref.URL)
	}

	w = httptest.NewRecorder()
	req = newRequest("PUT", "/api/projects/"+project.ID+"/resources/"+created.ID, map[string]any{
		"resource_ref": map[string]any{"url": "https://design.example.com/c/ab-C_1/proto"},
	})
	testHandler.UpdateProjectResource(w, withURLParams(req, "id", project.ID, "resourceId", created.ID))
	if w.Code != http.StatusBadRequest {
		t.Fatalf("update with /proto: expected 400, got %d: %s", w.Code, w.Body.String())
	}
}
