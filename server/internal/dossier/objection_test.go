package dossier

import (
	"encoding/json"
	"os"
	"reflect"
	"strings"
	"testing"
)

// The cases the TypeScript reader runs too.
func TestSharedObjectionCases(t *testing.T) {
	raw, err := os.ReadFile("../../../packages/core/dossier/objection-cases.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		Name, Body, Rest string
		Objections       []Objection
	}
	if err := json.Unmarshal(raw, &cases); err != nil {
		t.Fatal(err)
	}
	for _, c := range cases {
		got, rest := Objections(c.Body)
		if len(got)+len(c.Objections) > 0 && !reflect.DeepEqual(got, c.Objections) || rest != c.Rest {
			t.Errorf("%s: %+v rest %q", c.Name, got, rest)
		}
	}
}

func TestObjectionsAreAddedSettledAndKept(t *testing.T) {
	body, n, err := AddObjection("### A\n\nx", "Ada *1*", " not\nso <b>_sure_ ")
	if err != nil || n != 1 || !strings.HasSuffix(body, "\n\n### A\n\nx") {
		t.Fatalf("%q %d %v", body, n, err)
	}
	if got, _ := Objections(body); got[0].By != "Ada *1*" || got[0].Text != "not so <b>_sure_" {
		t.Fatalf("%+v", got)
	}
	if same, n, _ := AddObjection(body, "Ada *1*", "not so <b>_sure_"); same != body || n != 1 {
		t.Fatalf("said twice: %d %q", n, same)
	}
	body, n, _ = AddObjection(body, "Ben", "why")
	settled, ok := SettleObjection(body, 1)
	if got, rest := Objections(settled); n != 2 || !ok || !got[0].Settled || got[1].Settled || rest != "### A\n\nx" {
		t.Fatalf("%q", settled)
	}
	if _, ok := SettleObjection(body, 9); ok {
		t.Fatal("settled one that does not exist")
	}
	for _, bad := range []string{" ", strings.Repeat("ü", 1001)} {
		if _, _, err := AddObjection("", "A", bad); err == nil {
			t.Errorf("accepted %d characters", len(bad))
		}
	}
	// A whole rewrite keeps what it leaves out, and the numbers they had.
	kept, rest := Objections(KeepObjections(settled, "> Objection 1 (open) **Cy**: new\n\nRewritten"))
	if len(kept) != 3 || rest != "Rewritten" || kept[0].Number != 1 || !kept[0].Settled || kept[1].By != "Ben" || kept[2].Number != 3 {
		t.Fatalf("%+v %q", kept, rest)
	}
	if out := KeepObjections(settled, settled); out != settled {
		t.Fatalf("%q", out)
	}
}
