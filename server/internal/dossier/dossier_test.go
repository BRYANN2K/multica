package dossier

import (
	"encoding/json"
	"os"
	"strings"
	"testing"
)

// The cases the TypeScript reader runs too.
func TestSharedFormatCases(t *testing.T) {
	raw, err := os.ReadFile("../../../packages/core/dossier/format-cases.json")
	if err != nil {
		t.Fatal(err)
	}
	var cases []struct {
		Name     string    `json:"name"`
		Markdown string    `json:"markdown"`
		Preamble string    `json:"preamble"`
		Sections []Section `json:"sections"`
	}
	if err := json.Unmarshal(raw, &cases); err != nil {
		t.Fatal(err)
	}
	clean := func(s string) string { return strings.ReplaceAll(s, "\r", "") }
	for _, c := range cases {
		read := Parse(c.Markdown)
		if clean(read.Preamble) != c.Preamble {
			t.Errorf("%s: preamble = %q", c.Name, read.Preamble)
		}
		if len(read.Sections) != len(c.Sections) {
			t.Errorf("%s: %d sections, want %d", c.Name, len(read.Sections), len(c.Sections))
			continue
		}
		for i, s := range read.Sections {
			want := c.Sections[i]
			if s.Key != want.Key || s.Title != want.Title || s.Kind != want.Kind || clean(s.Body) != want.Body {
				t.Errorf("%s: section %d = %+v, want %+v", c.Name, i, s, want)
			}
		}
		if Is(c.Markdown) != (len(c.Sections) > 0) {
			t.Errorf("%s: Is = %v", c.Name, Is(c.Markdown))
		}
	}
}

const sample = "Ask.\n\n## A {#a}\n\none\n\n## B {#b .list}\n\n- x\n"

func TestReplaceLeavesTheRest(t *testing.T) {
	out, ok := Replace(sample, "a", "two\n\nlines")
	if !ok || out != "Ask.\n\n## A {#a}\n\ntwo\n\nlines\n\n## B {#b .list}\n\n- x\n" {
		t.Fatalf("%q", out)
	}
	out, _ = Replace(sample, "b", "- y")
	if out != "Ask.\n\n## A {#a}\n\none\n\n## B {#b .list}\n\n- y" {
		t.Fatalf("%q", out)
	}
	out, _ = Replace(sample, "a", "")
	if got := Parse(out); got.Sections[0].Body != "" || got.Sections[1].Body != "- x" {
		t.Fatalf("%q", out)
	}
	if _, ok := Replace(sample, "c", "z"); ok {
		t.Fatal("replaced a section that is not there")
	}
}

func TestCleanKeepsSectionsApart(t *testing.T) {
	if _, err := Clean("text\n## Mine {#other}"); err == nil {
		t.Error("a heading of another section was accepted")
	}
	body, err := Clean("```\ncode")
	if err != nil || body != "```\ncode\n```" {
		t.Errorf("open fence: %q %v", body, err)
	}
	out, _ := Replace(sample, "a", body)
	if len(Parse(out).Sections) != 2 {
		t.Errorf("a fence swallowed a section: %q", out)
	}
	added, err := Add("```\nleft open", "c", "C {x}", "list", "- z")
	if err != nil || len(Parse(added).Sections) != 1 || Parse(added).Sections[0].Title != "C x" {
		t.Errorf("%q %v", added, err)
	}
}

func TestVersionIgnoresWhatEditorsRewrite(t *testing.T) {
	if !Same("a  \r\n\r\n\r\nb\n", "a\n\nb") || Version("a") == Version("b") {
		t.Fatal("version")
	}
}

func TestAddFinding(t *testing.T) {
	body, id, err := AddFinding("", Finding{Severity: "High", Title: "Lost | data\nhere", Source: "a.go"})
	if err != nil || id != "F1" {
		t.Fatal(id, err)
	}
	body, id, err = AddFinding(body+"\n\nAfter.", Finding{Severity: "low", Title: "Two"})
	if err != nil || id != "F2" {
		t.Fatal(id, err)
	}
	want := "| # | Severity | Finding | Source | Evidence | Studio | Keep |\n| --- | --- | --- | --- | --- | --- | --- |\n" +
		"| F1 | high | Lost ｜ data here | a.go |  |  | yes |\n| F2 | low | Two |  |  |  | yes |\n\nAfter."
	if body != want {
		t.Fatalf("%q", body)
	}
	if _, _, err := AddFinding("", Finding{Severity: "urgent", Title: "x"}); err == nil {
		t.Error("unknown severity accepted")
	}
}

func TestLayoutKeepsWhatIsWritten(t *testing.T) {
	out, err := Layout("Ask.\n\n## Old {#old}\n\nkept\n\n## Gone {#gone}\n\n## B {#b}\n\nmine", []Section{
		{Key: "a", Title: "A", Kind: "list", Body: "- given"}, {Key: "b", Title: "New B", Body: "not this"},
	})
	want := "Ask.\n\n## A {#a .list}\n\n- given\n\n## New B {#b}\n\nmine\n\n## Old {#old}\n\nkept"
	if err != nil || out != want {
		t.Fatalf("%q %v", out, err)
	}
	if _, err := Layout("", []Section{{Key: "a", Title: "A", Body: "## X {#x}"}}); err == nil {
		t.Error("an answer opened a section")
	}
}
