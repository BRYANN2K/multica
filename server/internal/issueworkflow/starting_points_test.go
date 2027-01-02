package issueworkflow

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/multica-ai/multica/server/internal/issuestatus"
)

func pointsDefinition() Definition {
	return Definition{Steps: []Step{{StatusKey: issuestatus.Todo}, {StatusKey: "in_progress"}, {StatusKey: issuestatus.Done}, {StatusKey: issuestatus.Cancelled}}}
}

func manyPoints(n int) []StartingPoint {
	out := make([]StartingPoint, n)
	for i := range out {
		key := "p" + string(rune('a'+i%26)) + strings.Repeat("x", i/26)
		out[i] = StartingPoint{Key: key, Name: "Départ " + key}
	}
	return out
}

func mergePoints(t *testing.T, prev Definition, in FactoryInput) (Definition, error) {
	t.Helper()
	def := pointsDefinition()
	err := MergeFactory(&def, prev, in, nil, WorkflowRefs{}, "")
	return def, err
}

func TestStartingPointsCounts(t *testing.T) {
	for _, n := range []int{0, 1, 9, 20} {
		points := manyPoints(n)
		def, err := mergePoints(t, Definition{}, FactoryInput{StartingPoints: &points})
		if err != nil {
			t.Fatalf("%d starting points: %v", n, err)
		}
		raw, err := EncodeFactory(def)
		if err != nil {
			t.Fatal(err)
		}
		read := pointsDefinition()
		ApplyStoredFactory(&read, raw)
		if len(read.StartingPoints) != n {
			t.Fatalf("stored %d, read %d", n, len(read.StartingPoints))
		}
	}
	over := manyPoints(MaxStartingPoints + 1)
	if _, err := mergePoints(t, Definition{}, FactoryInput{StartingPoints: &over}); err == nil {
		t.Fatal("more than the limit must be refused")
	}
}

func TestStartingPointsKeptByAWriteThatDoesNotNameThem(t *testing.T) {
	lanes := []Lane{{Key: "court", Name: "Court"}, {Key: "long", Name: "Long"}}
	points := []StartingPoint{{Key: "un", Name: "Premier", LaneKey: "court", Sections: []DossierSection{{Key: "besoin", Title: "Le besoin"}}}}
	def, err := mergePoints(t, Definition{}, FactoryInput{Lanes: &lanes, StartingPoints: &points})
	if err != nil {
		t.Fatal(err)
	}
	if got := def.StartingPoints[0].Sections[0].Kind; got != "text" {
		t.Fatalf("kind defaults to text, got %q", got)
	}
	// An old client saves the steps only.
	kept, err := mergePoints(t, def, FactoryInput{})
	if err != nil {
		t.Fatal(err)
	}
	if len(kept.StartingPoints) != 1 || kept.StartingPoints[0].LaneKey != "court" {
		t.Fatalf("starting points lost: %+v", kept.StartingPoints)
	}
	// Removing the lane takes it off the starting point, without refusing.
	onlyLong := []Lane{{Key: "long", Name: "Long"}}
	dropped, err := mergePoints(t, def, FactoryInput{Lanes: &onlyLong})
	if err != nil {
		t.Fatal(err)
	}
	if dropped.StartingPoints[0].LaneKey != "" {
		t.Fatalf("lane kept after it was removed: %+v", dropped.StartingPoints[0])
	}
	if def.StartingPoints[0].LaneKey != "court" {
		t.Fatal("the previous definition was changed")
	}
	// An empty list clears them.
	none := []StartingPoint{}
	cleared, err := mergePoints(t, def, FactoryInput{StartingPoints: &none})
	if err != nil {
		t.Fatal(err)
	}
	if len(cleared.StartingPoints) != 0 {
		t.Fatalf("not cleared: %+v", cleared.StartingPoints)
	}
}

func TestStartingPointsValidation(t *testing.T) {
	bad := map[string]StartingPoint{
		"no name":           {Key: "a"},
		"bad key":           {Key: "A B", Name: "x"},
		"unknown lane":      {Key: "a", Name: "x", LaneKey: "nowhere"},
		"bad color":         {Key: "a", Name: "x", Color: "red"},
		"bad icon":          {Key: "a", Name: "x", Icon: "<svg>"},
		"unknown kind":      {Key: "a", Name: "x", Sections: []DossierSection{{Key: "s", Title: "S", Kind: "table"}}},
		"title with braces": {Key: "a", Name: "x", Sections: []DossierSection{{Key: "s", Title: "S {#t}"}}},
		"twice a section":   {Key: "a", Name: "x", Sections: []DossierSection{{Key: "s", Title: "S"}, {Key: "s", Title: "T"}}},
		"long label":        {Key: "a", Name: "x", Labels: []string{strings.Repeat("l", MaxNameRunes+1)}},
		"field no label":    {Key: "a", Name: "x", Fields: []StartField{{Key: "f"}}},
		"area no name":      {Key: "a", Name: "x", Audit: &StartAudit{Areas: []AuditArea{{Key: "z"}}}},
	}
	for name, point := range bad {
		points := []StartingPoint{point}
		if _, err := mergePoints(t, Definition{}, FactoryInput{StartingPoints: &points}); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
	twice := []StartingPoint{{Key: "a", Name: "x"}, {Key: "a", Name: "y"}}
	if _, err := mergePoints(t, Definition{}, FactoryInput{StartingPoints: &twice}); err == nil {
		t.Error("two starting points with one key: accepted")
	}
	// Any language and any name.
	points := []StartingPoint{{Key: "k1", Name: "監査", Color: "3B82F6", Icon: "scan-line", Labels: []string{" Bug ", "", "bug", "障害"},
		Audit: &StartAudit{Areas: []AuditArea{{Key: "a1", Name: "コード"}}}}}
	def, err := mergePoints(t, Definition{}, FactoryInput{StartingPoints: &points})
	if err != nil {
		t.Fatal(err)
	}
	if def.StartingPoints[0].Color != "#3b82f6" {
		t.Fatalf("color not normalized: %q", def.StartingPoints[0].Color)
	}
	if got := strings.Join(def.StartingPoints[0].Labels, ","); got != "Bug,障害" {
		t.Fatalf("labels = %q", got)
	}
	if raw, _ := json.Marshal(def.StartingPoints); !strings.Contains(string(raw), "監査") {
		t.Fatalf("name lost: %s", raw)
	}
}
